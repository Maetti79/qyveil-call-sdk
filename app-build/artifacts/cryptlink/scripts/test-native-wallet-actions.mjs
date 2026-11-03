import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react'), { act, create } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const root = new URL('../', import.meta.url).pathname;
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-native-wallet-ui-'));
const address = `G${'A'.repeat(55)}`;
const f = { available: false, language: 'en', state: 'active', listener: null, calls: [], resolve: null, error: null, auto: 'missing', address };
globalThis.__nativeWalletUI = f;
const stubs = {
  'expo-router': `import {useEffect} from 'react'; export const useFocusEffect=fn=>useEffect(fn,[fn]);`,
  'react-native': `export const View='View',StyleSheet={create:x=>x},AppState={
    get currentState(){return globalThis.__nativeWalletUI.state},
    addEventListener:(_,fn)=>{globalThis.__nativeWalletUI.listener=fn;return{remove(){globalThis.__nativeWalletUI.listener=null}}}};`,
  '@expo/vector-icons': "export const Feather='Feather';",
  '@/hooks/useColors': 'export const useColors=()=>({});',
  '@/providers/LanguageProvider': 'export const useLanguage=()=>({language:globalThis.__nativeWalletUI.language});',
  '@/components/ui': "export const Action='Action',AppText='AppText',Card='Card',Notice='Notice';",
  '@/lib/wallet/native-security': `export const walletCustodyAvailable=()=>globalThis.__nativeWalletUI.available;
    export const walletNetworkAvailable=network=>globalThis.__nativeWalletUI.available && (network==='testnet' || globalThis.__nativeWalletUI.mainnet===true);
    export async function openNativeWallet(...args){const f=globalThis.__nativeWalletUI;f.calls.push(args);
      if(f.auto && args[0]==='address'){const outcome=f.auto;f.auto=null;
        if(outcome==='missing')throw Error('WALLET_NOT_FOUND');return f.address}
      if(f.error)throw Error(f.error);return new Promise(resolve=>{f.resolve=resolve})}`,
};
try {
  const outfile = path.join(dir, 'ui.cjs');
  await build({ entryPoints: [path.join(root, 'components/wallet/NativeWalletActions.tsx')], outfile, bundle: true, platform: 'node', format: 'cjs',
    plugins: [{ name: 'native-ui-fixtures', setup(b) {
      b.onResolve({ filter: /^react(?:\/.*)?$/ }, args => ({ path: require.resolve(args.path), external: true }));
      b.onResolve({ filter: /.*/ }, args => args.path in stubs ? { path: args.path, namespace: 'fixture' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: stubs[args.path], loader: 'js' }));
    } }], logLevel: 'silent' });
  const { NativeWalletActions } = require(outfile);
  const received = []; let deleted = 0, missing = 0, view;
  const render = (network = 'testnet', management = false, key = 'one') => React.createElement(NativeWalletActions,
    { key, network, management, onAddress: a => received.push(a), onDeleted: () => deleted++, onMissing: () => missing++ });
  const all = id => view.root.findAllByProps({ testID: id });
  const button = id => view.root.findByProps({ testID: id });
  await act(async () => { view = create(render()); });
  assert.equal(f.calls.length, 0, 'old/unavailable binary never called');
  assert.equal(all('native-wallet-create').length, 0);
  f.available = true;
  await act(async () => view.update(render()));
  assert.deepEqual(f.calls.at(-1), ['address', 'testnet', true], 'automatic public address only, no PIN');
  assert.equal(missing, 1, 'missing cached wallet clears old public overview');
  for (const id of ['native-wallet-create', 'native-wallet-restore']) assert.equal(all(id).length, 1);
  for (const id of ['native-wallet-backup', 'native-wallet-delete', 'native-wallet-open']) assert.equal(all(id).length, 0);
  for (const [code, re] of [['WALLET_RECOVERY_UNAVAILABLE', /original app access/], ['WALLET_RECOVERY_MISMATCH', /remains unchanged/]]) {
    f.error = code;
    await act(async () => button('native-wallet-restore').props.onPress());
    assert.match(JSON.stringify(view.toJSON()), re);
  }
  f.error = null;
  await act(async () => button('native-wallet-restore').props.onPress());
  assert.deepEqual(f.calls.at(-1), ['restore', 'testnet', true], 'no seed or PIN crosses bridge');
  await act(async () => f.resolve(address));
  assert.deepEqual(received, [address]);
  assert.equal(all('native-wallet-restore').length, 0, 'existing wallet hides onboarding');
  await act(async () => view.update(render('testnet', true)));
  for (const id of ['native-wallet-backup', 'native-wallet-delete']) assert.equal(all(id).length, 1);
  for (const id of ['native-wallet-create', 'native-wallet-restore']) assert.equal(all(id).length, 0, 'Manage only exposes backup/delete');
  f.error = 'WALLET_CAPTURE_REQUIRED';
  await act(async () => button('native-wallet-backup').props.onPress());
  assert.match(JSON.stringify(view.toJSON()), /screen protection/i);
  f.error = null;
  await act(async () => button('native-wallet-backup').props.onPress());
  assert.deepEqual(f.calls.at(-1), ['backup', 'testnet', true]);
  await act(async () => view.update(render('mainnet', true)));
  await act(async () => f.resolve(address));
  assert.deepEqual(received, [address], 'network switch rejects late backup result');
  assert.equal(all('native-wallet-backup').length, 0);
  assert.match(JSON.stringify(view.toJSON()), /Mainnet requires a new iPhone build/);
  f.auto = 'public';
  await act(async () => view.update(render('testnet', true)));
  assert.equal(received.length, 2);
  await act(async () => button('native-wallet-backup').props.onPress());
  await act(async () => { f.state = 'background'; f.listener('background'); });
  await act(async () => f.resolve(address));
  assert.equal(received.length, 2, 'background rejects late native result');
  const count = f.calls.length;
  await act(async () => button('native-wallet-delete').props.onPress());
  assert.equal(f.calls.length, count, 'no presentation from background');
  f.state = 'active';
  await act(async () => button('native-wallet-delete').props.onPress());
  assert.deepEqual(f.calls.at(-1), ['delete', 'testnet', true]);
  await act(async () => f.resolve(address));
  assert.equal(deleted, 1);
  assert.equal(all('native-wallet-delete').length, 0, 'deleted wallet no longer offers actions');
  assert.match(JSON.stringify(view.toJSON()), /No wallet on this network/);
  f.mainnet = true; f.auto = 'missing';
  await act(async () => view.update(render('mainnet')));
  assert.deepEqual(f.calls.at(-1), ['address', 'mainnet', true], 'new binary reads its separate Mainnet wallet');
  assert.equal(all('native-wallet-create').length, 1);
  await act(async () => button('native-wallet-create').props.onPress());
  assert.deepEqual(f.calls.at(-1), ['create', 'mainnet', true]);
  await act(async () => f.resolve(address));
  await act(async () => view.update(render('mainnet', true)));
  assert.equal(all('native-wallet-backup').length, 1);
  await act(async () => view.unmount());
  console.log('PASS native Wallet/Manage separation: capability/Mainnet gates, automatic public-only read, create/restore vs backup/delete, no secret bridge, missing/deleted wallet, capture denial, stale network and background rejection. Native UIKit confirmation and PIN dialogs not exercised.');
} finally {
  await rm(dir, { recursive: true, force: true }); delete globalThis.__nativeWalletUI;
}
