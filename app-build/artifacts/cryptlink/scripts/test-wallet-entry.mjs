import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react'), { act, create } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-wallet-'));
const root = new URL('../', import.meta.url).pathname;
const state = { language: 'de', profile: 'experimental', enabled: undefined, fail: false, network: undefined };
globalThis.__walletTest = state;
const stubs = {
  'react-native': "export const Platform={OS:'ios'},Switch='Switch',View='View';export function Modal({visible,children}){return visible?children:null;}",
  '@/providers/VaultProvider': `export const useVault=()=>({ready:true,available:true,settings:{stellarWallet:globalThis.__walletTest.enabled,walletNetwork:globalThis.__walletTest.network},
    saveSettings:async patch=>{if(globalThis.__walletTest.fail)throw Error('save');
      if('stellarWallet' in patch)globalThis.__walletTest.enabled=patch.stellarWallet;
      if('walletNetwork' in patch)globalThis.__walletTest.network=patch.walletNetwork;}});`,
  '@/providers/LanguageProvider': "export const useLanguage=()=>({language:globalThis.__walletTest.language});",
  '@/lib/security-profile': "export const useSecurityProfile=()=>({ready:true,busy:false,profile:globalThis.__walletTest.profile});",
  '@/hooks/useColors': 'export const useColors=()=>({});',
  './ui': "export const Action='Action',Card='Card',AppText='AppText',Notice='Notice';",
};
try {
  await build({
    entryPoints: [path.join(root, 'components/WalletSettings.tsx'), path.join(root, 'lib/wallet-policy.ts')],
    outdir: dir, bundle: true, platform: 'node', format: 'cjs', external: ['react'],
    plugins: [{ name: 'wallet-fixture', setup(b) {
      b.onResolve({ filter: /^react(?:\/.*)?$/ }, args => ({ path: require.resolve(args.path), external: true }));
      b.onResolve({ filter: /.*/ }, args => args.path in stubs ? { path: args.path, namespace: 'stub' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'stub' }, args => ({ contents: stubs[args.path], loader: 'js' }));
    } }],
  });
  const { walletAvailable } = require(path.join(dir, 'lib/wallet-policy.js'));
  const valid = { ready: true, available: true, enabled: true, profileReady: true, profileBusy: false, profile: 'experimental' };
  assert.equal(walletAvailable(valid), true);
  for (const patch of [{ enabled: undefined }, { enabled: 'true' }, { enabled: false }, { ready: false },
    { available: false }, { profileReady: false }, { profileBusy: true }, { profile: 'secure' }, { profile: 'paranoid' }]) {
    assert.equal(walletAvailable({ ...valid, ...patch }), false);
  }
  const { WalletSettings } = require(path.join(dir, 'components/WalletSettings.js'));
  let view;
  await act(async () => { view = create(React.createElement(WalletSettings)); });
  const toggle = () => view.root.findByProps({ testID: 'stellar-wallet-toggle' });
  const mainnet = () => view.root.findByProps({ testID: 'wallet-mainnet-toggle' });
  assert.equal(toggle().props.value, false, 'default off');
  await act(async () => { await toggle().props.onValueChange(true); });
  assert.equal(state.enabled, true);
  await act(async () => { view.update(React.createElement(WalletSettings)); });
  assert.equal(toggle().props.value, true);
  assert.equal(mainnet().props.value, false, 'off means Testnet by default');
  assert.doesNotMatch(JSON.stringify(view.toJSON()), /Stellar-Netzwerk|Aktiv:|Entwicklungsstufe|keine sichere Verwahrung/);
  await act(async () => { mainnet().props.onValueChange(true); await new Promise(r => setTimeout(r, 0)); });
  assert.equal(state.network, 'mainnet', 'Mainnet selected directly, same as Testnet');
  assert.equal(view.root.findAllByProps({ testID: 'wallet-mainnet-confirm' }).length, 0);
  await act(async () => { view.update(React.createElement(WalletSettings)); });
  assert.equal(mainnet().props.value, true, 'on means Mainnet');
  await act(async () => { await mainnet().props.onValueChange(false); });
  assert.equal(state.network, 'testnet');
  await act(async () => { view.update(React.createElement(WalletSettings)); });
  state.fail = true;
  await act(async () => { await mainnet().props.onValueChange(true); });
  assert.equal(state.network, 'testnet', 'failed network save preserves Testnet');
  assert.equal(mainnet().props.value, false);
  await act(async () => { await toggle().props.onValueChange(false); });
  assert.equal(state.enabled, true, 'failed save retains persisted value');
  assert.equal(view.root.findAllByType('Notice').length, 1);
  state.profile = 'secure';
  await act(async () => { view.update(React.createElement(WalletSettings)); });
  assert.equal(toggle().props.disabled, true);
  assert.equal(toggle().props.value, false);
  state.language = 'en';
  await act(async () => { view.update(React.createElement(WalletSettings)); });
  assert.match(JSON.stringify(view.toJSON()), /Experimental profile/);
  await act(async () => view.unmount());
  const tabs = await readFile(path.join(root, 'app/(tabs)/_layout.tsx'), 'utf8');
  assert.match(tabs, /name="wallet" hidden=\{!wallet\}/);
  assert.match(tabs, /href: wallet \? '\/\(tabs\)\/wallet' : null/);
  const route = await readFile(path.join(root, 'app/(tabs)/wallet.tsx'), 'utf8');
  assert.match(route, /if \(!enabled\) return <Redirect/);
  const home = await readFile(path.join(root, 'components/WalletHome.tsx'), 'utf8');
  assert.doesNotMatch(home, /wallet-inspector|wallet-address-input|wallet-query|wallet-disconnect/, 'no public-address inspector entry or form');
  const profile = await readFile(path.join(root, 'components/SecurityProfileSettings.tsx'), 'utf8');
  assert.match(profile, /stellarWallet: false/);
  console.log('PASS wallet entry: default off, eligibility gates, DE/EN toggle, direct Mainnet selection (no extra gate), Testnet reset, save failure, both tab paths, direct-route guard and profile reset. No signing or device evidence.');
} finally { await rm(dir, { recursive: true, force: true }); }
