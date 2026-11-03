import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react'), { act, create } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-stellar-receive-'));
const root = new URL('../', import.meta.url).pathname;
const f = { language: 'en', copied: [], shares: [], fail: false };
globalThis.__stellarReceive = f;
const stubs = {
  'react-native': `export const View='View',ScrollView='ScrollView',Pressable='Pressable',Modal='Modal',
    StyleSheet={create:x=>x},Share={share:async x=>{const s=globalThis.__stellarReceive;if(s.fail)throw Error('share');s.shares.push(x)}};`,
  'expo-clipboard': `export async function setStringAsync(value){const s=globalThis.__stellarReceive;if(s.fail)throw Error('copy');s.copied.push(value)}`,
  'react-native-qrcode-svg': "export default 'QR';",
  'react-native-safe-area-context': 'export const useSafeAreaInsets=()=>({top:0,bottom:0});',
  '@/hooks/useColors': 'export const useColors=()=>({});',
  '@/providers/LanguageProvider': 'export const useLanguage=()=>({language:globalThis.__stellarReceive.language});',
  '@/components/ui': "export const Action='Action',AppText='AppText',Card='Card',IconAction='IconAction',Notice='Notice';",
};
try {
  const outfile = path.join(dir, 'receive.cjs');
  await build({
    entryPoints: [path.join(root, 'components/wallet/ReceiveModal.tsx')], outfile,
    bundle: true, platform: 'node', format: 'cjs',
    plugins: [{ name: 'receive', setup(b) {
      b.onResolve({ filter: /^react(?:\/.*)?$/ }, args => ({ path: require.resolve(args.path), external: true }));
      b.onResolve({ filter: /.*/ }, args => args.path in stubs ? { path: args.path, namespace: 'stub' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'stub' }, args => ({ contents: stubs[args.path], loader: 'js' }));
    } }],
  });
  const { ReceiveModal } = require(outfile);
  const { StrKey } = await import('@stellar/stellar-sdk/base');
  const address = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(1));
  const account = { address, network: 'testnet', activated: true,
    balances: [{ code: 'XLM', state: 'ready' }, { code: 'USDC', state: 'ready' }, { code: 'EURC', state: 'missing-trustline' }] };
  let closed = false, view;
  await act(async () => { view = create(React.createElement(ReceiveModal, { account, onClose: () => { closed = true; } })); });
  assert.equal(f.copied.length + f.shares.length, 0, 'no automatic clipboard or share');
  const shownAddress = view.root.findByProps({ testID: 'wallet-receive-address' });
  assert.equal(React.Children.toArray(shownAddress.props.children).join(''), `${address.slice(0, 28)}\n${address.slice(28)}`, 'two equal address lines');
  assert.equal(shownAddress.props.numberOfLines, 2);
  assert.doesNotMatch(JSON.stringify(view.toJSON()), /Only use for your own accounts|Senders must choose/);
  assert.equal(view.root.findByType('QR').props.value, address, 'QR contains only the full public Stellar address, not a payment URI');
  await act(async () => { view.root.findAllByType('Pressable')[1].props.onPress(); });
  assert.equal(view.root.findByType('QR').props.value, address, 'USDC uses the same full receiving address');
  await act(async () => { await view.root.findByProps({ testID: 'wallet-copy-address' }).props.onPress(); });
  assert.deepEqual(f.copied, [address]);
  await act(async () => { await view.root.findByProps({ testID: 'wallet-share-address' }).props.onPress(); });
  assert.ok(f.shares[0].message.includes('network_passphrase=Test%20SDF'));
  assert.ok(f.shares[0].message.includes('asset_code=USDC'));
  f.fail = true;
  await act(async () => { await view.root.findByProps({ testID: 'wallet-copy-address' }).props.onPress(); });
  assert.match(JSON.stringify(view.toJSON()), /Action did not complete/);
  await act(async () => { view.root.findAllByType('Pressable')[2].props.onPress(); });
  assert.equal(view.root.findAllByType('QR').length, 0, 'missing trustline cannot receive stablecoin');
  assert.equal(view.root.findAllByProps({ testID: 'wallet-copy-address' }).length, 0);
  await act(async () => { view.root.findByType('IconAction').props.onPress(); });
  assert.equal(closed, true);
  await act(async () => view.unmount());
  f.language = 'de';
  await act(async () => { view = create(React.createElement(ReceiveModal, {
    account: { ...account, activated: false, network: 'mainnet' }, onClose() {},
  })); });
  assert.match(JSON.stringify(view.toJSON()), /Konto nicht aktiviert/);
  assert.doesNotMatch(JSON.stringify(view.toJSON()), /Nur für eigene Konten|Absender müssen/);
  assert.equal(view.root.findByType('QR').props.value, address, 'Mainnet QR is also the raw receiving address');
  const nextAddress = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(2));
  await act(async () => view.update(React.createElement(ReceiveModal, {
    account: { ...account, network: 'mainnet', address: nextAddress, balances: account.balances.map(b => ({ ...b, state: 'ready' })) }, onClose() {},
  })));
  for (let index = 0; index < 3; index++) {
    await act(async () => { view.root.findAllByType('Pressable')[index].props.onPress(); });
    assert.equal(view.root.findByType('QR').props.value, nextAddress, 'all assets use the current wallet, never a stale address or issuer');
  }
  await act(async () => view.update(React.createElement(ReceiveModal, {
    account: { ...account, address: 'S'.repeat(56) }, onClose() {},
  })));
  assert.equal(view.root.findAllByType('QR').length, 0, 'invalid/private address must not produce a receiving QR');
  await act(async () => view.update(React.createElement(ReceiveModal, { account: null, onClose() {} })));
  assert.equal(view.toJSON(), null, 'no account means no residual QR or address');
  await act(async () => view.unmount());
  console.log('PASS real receive component: exact public-address QR on both networks/all assets, no stale/issuer/private address, copy/share payloads, errors, missing trustline, activation, DE/EN, close and cleared-account hiding.');
} finally { await rm(dir, { recursive: true, force: true }); }
