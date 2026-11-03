import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react'), { act, create } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-stellar-lifecycle-'));
const root = new URL('../', import.meta.url).pathname;
const f = { network: 'testnet', eligible: true, focused: true, status: 'active', listeners: new Set(), pending: [], deny: null, admit: null };
globalThis.__stellarLifecycle = f;
const stubs = {
  'react-native': `export const AppState={get currentState(){return globalThis.__stellarLifecycle.status},
    addEventListener(_,fn){const x=globalThis.__stellarLifecycle.listeners;x.add(fn);return{remove(){x.delete(fn)}}}};`,
  'expo-router': 'export const useIsFocused=()=>globalThis.__stellarLifecycle.focused;',
  '@/providers/VaultProvider': 'export const useVault=()=>({settings:{walletNetwork:globalThis.__stellarLifecycle.network}});',
  './useWalletAvailability': 'export const useWalletAvailability=()=>globalThis.__stellarLifecycle.eligible;',
  './horizon': `export const fetchStellarAccount=(network,address,signal)=>new Promise((resolve,reject)=>
    globalThis.__stellarLifecycle.pending.push({network,address,signal,resolve,reject}));`,
  '@/lib/wallet/native-security': `export async function assertWalletReadAccess(){
    const f=globalThis.__stellarLifecycle;if(f.deny)throw Error(f.deny);if(f.admit)await f.admit;}
    export async function revokeNativeWalletAuthorization(){const f=globalThis.__stellarLifecycle;f.revocations=(f.revocations??0)+1;if(f.revokeFail)throw Error('native cancellation failed');}`,
};
try {
  const outfile = path.join(dir, 'hook.cjs');
  await build({
    entryPoints: [path.join(root, 'hooks/useStellarAccount.ts')], outfile,
    bundle: true, platform: 'node', format: 'cjs',
    plugins: [{ name: 'lifecycle', setup(b) {
      b.onResolve({ filter: /^react(?:\/.*)?$/ }, args => ({ path: require.resolve(args.path), external: true }));
      b.onResolve({ filter: /.*/ }, args => args.path in stubs ? { path: args.path, namespace: 'stub' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'stub' }, args => ({ contents: stubs[args.path], loader: 'js' }));
    } }],
  });
  const { useStellarAccount } = require(outfile);
  let api;
  function Harness() { api = useStellarAccount(); return null; }
  let view;
  const rerender = () => view.update(React.createElement(Harness));
  await act(async () => { view = create(React.createElement(Harness)); });
  const { StrKey } = await import('@stellar/stellar-sdk/base');
  const address = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(1));
  const snapshot = { network: 'testnet', address, activated: true, balances: [], reserve: '1', ledger: 1 };
  await act(async () => api.setDraft(address));
  await act(async () => api.connect());
  assert.equal(f.pending.length, 0, 'typing/submit without consent never queries');
  await act(async () => api.setConsent(true));
  let request;
  await act(async () => { request = api.connect(); });
  assert.equal(f.pending.length, 1);
  await act(async () => { f.pending[0].resolve(snapshot); await request; });
  assert.equal(api.account.address, address);
  await act(async () => { request = api.refresh(); });
  await act(async () => {
    f.status = 'background';
    for (const listener of f.listeners) listener('background');
  });
  assert.equal(api.account, null);
  assert.equal(api.draft, '');
  assert.equal(api.consent, false);
  assert.equal(f.pending[1].signal.aborted, true);
  await act(async () => { f.pending[1].resolve(snapshot); await request; });
  assert.equal(api.account, null, 'background result discarded');
  f.status = 'active';
  await act(async () => { api.setDraft(address); api.setConsent(true); });
  await act(async () => { request = api.connect(); });
  f.network = 'mainnet';
  await act(async () => rerender());
  assert.equal(api.account, null);
  assert.equal(api.consent, false, 'network switch requires new consent');
  await act(async () => { f.pending[2].resolve(snapshot); await request; });
  assert.equal(api.account, null, 'testnet cannot overwrite mainnet view');
  await act(async () => { api.setDraft(address); api.setConsent(true); });
  await act(async () => { request = api.connect(); });
  assert.equal(f.pending[3].network, 'mainnet');
  await act(async () => api.setConsent(false));
  assert.equal(f.pending[3].signal.aborted, true);
  await act(async () => { f.pending[3].resolve({ ...snapshot, network: 'mainnet' }); await request; });
  assert.equal(api.account, null, 'revoked consent suppresses late result');
  await act(async () => { api.setDraft(address); api.setConsent(true); });
  await act(async () => { request = api.connect(); });
  f.focused = false;
  await act(async () => rerender());
  assert.equal(api.account, null);
  assert.equal(api.draft, '');
  await act(async () => { f.pending[4].resolve({ ...snapshot, network: 'mainnet' }); await request; });
  assert.equal(api.account, null, 'tab departure cancels view');
  const calls = f.pending.length;
  await act(async () => api.connect());
  assert.equal(f.pending.length, calls);
  f.focused = true;
  await act(async () => rerender());
  await act(async () => { api.setDraft(address); api.setConsent(true); });
  f.revokeFail = true;
  await act(async () => api.connect());
  assert.equal(api.error, 'WALLET_LOCKED');
  assert.equal(f.pending.length, calls, 'failed native cancellation blocks the query');
  f.revokeFail = false;
  f.deny = 'NATIVE_REQUIRED';
  await act(async () => api.connect());
  assert.equal(api.error, 'NATIVE_REQUIRED');
  assert.equal(f.pending.length, calls, 'missing native module never contacts Horizon');
  f.deny = 'WALLET_LOCKED';
  await act(async () => api.connect());
  assert.equal(api.error, 'WALLET_LOCKED');
  assert.equal(f.pending.length, calls, 'Panic/locked native session never contacts Horizon');
  f.deny = null;
  let grant;
  f.admit = new Promise(resolve => { grant = resolve; });
  await act(async () => { request = api.connect(); });
  await act(async () => api.setConsent(false));
  await act(async () => { grant(); await request; });
  assert.equal(f.pending.length, calls, 'late native approval cannot undo consent revocation');
  f.admit = null;
  f.eligible = false;
  await act(async () => rerender());
  await act(async () => api.connect());
  assert.equal(f.pending.length, calls, 'disabled wallet cannot query');
  await act(async () => view.unmount());
  assert.equal(f.listeners.size, 0);
  assert.ok(f.revocations >= 8, 'scope changes also revoke native approvals');
  console.log('PASS real account hook: explicit consent, memory-only state, background/blur/network/profile clearing, aborts, stale-result rejection, consent revocation and unmount cleanup. Native boundary not exercised.');
} finally { await rm(dir, { recursive: true, force: true }); }
