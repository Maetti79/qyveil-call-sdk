import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const fixture = { platform: 'ios', native: null, loads: 0 };
globalThis.__walletNative = fixture;
async function client() {
  const out = await build({
    entryPoints: [new URL('../lib/wallet/native-security.ts', import.meta.url).pathname],
    bundle: true, write: false, format: 'cjs', platform: 'node',
    plugins: [{ name: 'native-boundary', setup(b) {
      b.onResolve({ filter: /^(react-native|expo)$/ }, args => ({ path: args.path, namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, args => ({
        contents: args.path === 'react-native' ? 'export const Platform={OS:globalThis.__walletNative.platform};'
          : 'export function requireOptionalNativeModule(){globalThis.__walletNative.loads++;return globalThis.__walletNative.native;}',
      }));
    } }],
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}
let api = await client();
await assert.rejects(api.assertWalletReadAccess(), /NATIVE_REQUIRED/);
fixture.native = { walletSecurityVersion: () => 0, walletReadAccess: async () => true };
api = await client();
await assert.rejects(api.assertWalletReadAccess(), /NATIVE_REQUIRED/);
fixture.native = { walletSecurityVersion: () => 1 };
api = await client();
await assert.rejects(api.assertWalletReadAccess(), /NATIVE_REQUIRED/);
for (const value of [false, 'true', 1, null, undefined]) {
  fixture.native = { walletSecurityVersion: () => 1, walletReadAccess: async () => value, walletCancelAuthorization: async () => {} };
  api = await client();
  await assert.rejects(api.assertWalletReadAccess(), /WALLET_LOCKED/);
}
fixture.native = { walletSecurityVersion: () => 1, walletReadAccess: async () => { throw Error('native failure'); }, walletCancelAuthorization: async () => {} };
api = await client();
await assert.rejects(api.assertWalletReadAccess(), /native failure/);
fixture.native = { walletSecurityVersion: () => 1, walletReadAccess: async () => true };
api = await client();
await assert.rejects(api.assertWalletReadAccess(), /NATIVE_REQUIRED/);
await assert.rejects(api.revokeNativeWalletAuthorization(), /NATIVE_REQUIRED/);
const cancel = async () => { fixture.cancelled = (fixture.cancelled ?? 0) + 1; };
fixture.native = { walletSecurityVersion: () => 1, walletReadAccess: async () => true, walletCancelAuthorization: cancel };
api = await client();
await api.assertWalletReadAccess();
await api.revokeNativeWalletAuthorization();
assert.equal(fixture.cancelled, 1);
assert.equal(api.walletCustodyAvailable(), false, 'security v1 alone does not enable native custody');
let opens = [];
const { StrKey } = await import('@stellar/stellar-sdk/base');
const address = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(7));
fixture.native = {
  walletSecurityVersion: () => 1, walletCustodyVersion: () => 3,
  walletReadAccess: async () => true, walletCancelAuthorization: cancel,
  walletOpenNative: async (...args) => { opens.push(args); return address; },
};
api = await client();
assert.equal(api.walletCustodyAvailable(), true);
fixture.native.walletCustodyVersion = () => 1;
assert.equal(api.walletCustodyAvailable(), false, 'old custody binary cannot offer restoration');
await assert.rejects(api.openNativeWallet('restore', 'testnet', true), /NATIVE_REQUIRED/);
fixture.native.walletCustodyVersion = () => 2;
assert.equal(api.walletCustodyAvailable(), false, 'old PIN-for-view binary cannot implement the new policy');
await assert.rejects(api.openNativeWallet('delete', 'testnet', true), /NATIVE_REQUIRED/);
fixture.native.walletCustodyVersion = () => 3;
assert.equal(await api.openNativeWallet('create', 'testnet', true), address);
assert.deepEqual(opens, [['create', 'testnet', true]], 'no PIN or secret argument on the bridge');
assert.equal(await api.openNativeWallet('restore', 'testnet', false), address);
assert.deepEqual(opens[1], ['restore', 'testnet', false], 'restoration accepts no JavaScript secret fields');
await assert.rejects(api.openNativeWallet('create', 'mainnet', false), /WALLET_REJECTED/);
await assert.rejects(api.openNativeWallet('sign', 'testnet', true), /WALLET_REJECTED/);
assert.equal(opens.length, 2);
fixture.native.walletReadAccess = async () => false;
await assert.rejects(api.openNativeWallet('backup', 'testnet', true), /WALLET_LOCKED/);
assert.equal(opens.length, 2, 'Panic/locked native admission denies modal launch');
fixture.native.walletReadAccess = async () => true;
assert.equal(await api.openNativeWallet('address', 'testnet', true), address);
assert.deepEqual(opens.at(-1), ['address', 'testnet', true], 'public view never forwards a PIN');
assert.equal(await api.openNativeWallet('delete', 'testnet', true), address);
assert.deepEqual(opens.at(-1), ['delete', 'testnet', true], 'deletion confirmation and PIN stay native');
fixture.native.walletOpenNative = async () => 'S'.repeat(56);
await assert.rejects(api.openNativeWallet('address', 'testnet', true), /WALLET_REJECTED/);
fixture.native.walletOpenNative = async () => { throw { code: 'WALLET_CAPTURE_REQUIRED', message: 'must not expose raw text' }; };
await assert.rejects(api.openNativeWallet('backup', 'testnet', false), /^Error: WALLET_CAPTURE_REQUIRED$/);
fixture.native.walletOpenNative = async () => { throw { code: 'WALLET_RECOVERY_MISMATCH' }; };
await assert.rejects(api.openNativeWallet('restore', 'testnet', false), /^Error: WALLET_RECOVERY_MISMATCH$/);
assert.equal(api.walletNetworkAvailable('mainnet'), false, 'old binary remains Testnet-only');
fixture.native.walletMainnetVersion = () => 1;
fixture.native.walletOpenNative = async (...args) => { opens.push(args); return address; };
assert.equal(api.walletNetworkAvailable('mainnet'), true);
for (const mode of ['create', 'address', 'restore', 'backup', 'delete']) {
  assert.equal(await api.openNativeWallet(mode, 'mainnet', false), address);
  assert.deepEqual(opens.at(-1), [mode, 'mainnet', false], 'Mainnet stays bound across the bridge');
}
await assert.rejects(api.openNativeWallet('create', 'other', false), /WALLET_REJECTED/);
fixture.native.walletReadAccess = async () => false;
await assert.rejects(api.openNativeWallet('backup', 'mainnet', false), /WALLET_LOCKED/);
fixture.native.walletReadAccess = async () => true;
fixture.native.walletPaymentVersion = () => 1;
const payments = [];
fixture.native.walletExecutePayment = async (raw, english) => {
  const request = JSON.parse(raw); payments.push([request, english]);
  return JSON.stringify({ status: 'confirmed', hash: 'b'.repeat(64), network: request.network, source: request.source });
};
for (const network of ['testnet', 'mainnet']) {
  const request = { action: 'trustline', network, source: address, asset: 'USDC' };
  assert.equal(api.walletPaymentAvailable(network), true);
  const result = await api.executeNativeWalletPayment(request, false);
  assert.equal(result.network, network);
  assert.deepEqual(payments.at(-1), [request, false], 'only public intent crosses to native signing');
  await assert.rejects(api.executeNativeWalletPayment({ ...request, xdr: 'untrusted' }, false), /WALLET_REJECTED/);
}
fixture.native.walletMainnetVersion = undefined;
assert.equal(api.walletPaymentAvailable('mainnet'), false);
await assert.rejects(api.executeNativeWalletPayment({ action: 'trustline', network: 'mainnet', source: address, asset: 'USDC' }, false), /NATIVE_REQUIRED/);
fixture.platform = 'web';
const loaded = fixture.loads;
api = await client();
await api.assertWalletReadAccess();
assert.equal(api.walletCustodyAvailable(), false);
await assert.rejects(api.openNativeWallet('create', 'testnet', true), /NATIVE_REQUIRED/);
assert.equal(fixture.loads, loaded, 'browser public-account mode never loads a native wallet or key store');
fixture.platform = 'android';
api = await client();
await assert.rejects(api.assertWalletReadAccess(), /NATIVE_REQUIRED/);
assert.equal(fixture.loads, loaded, 'unsupported platform does not try a web custody fallback');
console.log('PASS wallet native client: Mainnet capability and network gates, strict normal admission, public G results only, error normalization, no PIN/secret bridge arguments, public-only browser and unsupported platform denial.');
