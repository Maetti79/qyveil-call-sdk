import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react'), { create, act } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const root = new URL('../', import.meta.url).pathname;
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-wallet-pull-'));
const f = { os: 'web', refreshes: 0, language: 'en' };
globalThis.__walletPull = f;
const stubs = {
  'react-native': `export const Platform={get OS(){return globalThis.__walletPull.os}},
    ScrollView='ScrollView',RefreshControl='RefreshControl',View='View',ActivityIndicator='ActivityIndicator',
    Pressable='Pressable',StyleSheet={create:x=>x};`,
  '@expo/vector-icons': "export const Feather='Feather';",
  '@/hooks/useColors': "export const useColors=()=>({primary:'#60ff32'});",
  '@/providers/LanguageProvider': "export const useLanguage=()=>({language:globalThis.__walletPull.language});",
  '@/components/ui': "export const layout={page:{},row:{}},AppText='AppText';",
};
try {
  await build({ entryPoints: { pull: path.join(root, 'components/wallet/WalletScrollView.tsx'),
    nav: path.join(root, 'components/wallet/WalletNavigation.tsx') }, outdir: dir, outExtension: { '.js': '.cjs' }, bundle: true,
    platform: 'node', format: 'cjs', plugins: [{ name: 'pull-fixtures', setup(b) {
      b.onResolve({ filter: /^react(?:\/.*)?$/ }, args => ({ path: require.resolve(args.path), external: true }));
      b.onResolve({ filter: /.*/ }, args => args.path in stubs ? { path: args.path, namespace: 'fixture' } : null);
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: stubs[args.path], loader: 'js' }));
    } }], logLevel: 'silent' });
  const { WalletScrollView } = require(path.join(dir, 'pull.cjs'));
  const render = (refreshing = false, enabled = true) => React.createElement(WalletScrollView,
    { refreshing, enabled, bottomPad: 40, onRefresh: () => { f.refreshes++; } }, 'Wallet');
  let view;
  await act(async () => { view = create(render()); });
  const scroll = () => view.root.findByProps({ testID: 'wallet-scroll' }).props;
  const touch = (x, y, count = 1) => ({ nativeEvent: { touches: Array.from({ length: count }, () => ({ pageX: x, pageY: y })) } });
  const pull = async (distance = 100, dx = 0) => act(async () => {
    scroll().onTouchStart(touch(20, 50)); scroll().onTouchMove(touch(20 + dx, 50 + distance)); scroll().onTouchEnd();
  });
  await pull(40); assert.equal(f.refreshes, 0, 'short drag ignored');
  await pull(100, 70); assert.equal(f.refreshes, 0, 'horizontal gesture ignored');
  await act(async () => scroll().onScroll({ nativeEvent: { contentOffset: { y: 50 } } }));
  await pull(); assert.equal(f.refreshes, 0, 'not at top: no refresh');
  await act(async () => scroll().onScroll({ nativeEvent: { contentOffset: { y: 0 } } }));
  await pull(); assert.equal(f.refreshes, 1, 'downward pull at top refreshes');
  await pull(); assert.equal(f.refreshes, 1, 'duplicate pull blocked until completion');
  await act(async () => view.update(render(true)));
  assert.equal(view.root.findAllByProps({ testID: 'wallet-refreshing' }).length, 1);
  await pull(); assert.equal(f.refreshes, 1, 'busy pull ignored');
  await act(async () => view.update(render(false, false)));
  await pull(); assert.equal(f.refreshes, 1, 'no wallet: disabled');
  await act(async () => view.update(render()));
  await act(async () => {
    scroll().onTouchStart(touch(20, 50)); scroll().onTouchMove(touch(20, 160, 2)); scroll().onTouchEnd();
  });
  assert.equal(f.refreshes, 1, 'pinch is not a refresh');
  await act(async () => scroll().onAccessibilityAction({ nativeEvent: { actionName: 'refresh' } }));
  assert.equal(f.refreshes, 2, 'accessible refresh action');
  await act(async () => view.unmount());
  f.os = 'ios';
  await act(async () => { view = create(render()); });
  assert.equal(scroll().alwaysBounceVertical, true, 'short iPhone lists still allow pulling');
  assert.equal(scroll().onTouchStart, undefined, 'no competing web gesture on iPhone');
  await act(async () => scroll().refreshControl.props.onRefresh());
  assert.equal(f.refreshes, 3);
  await act(async () => view.update(render(true)));
  assert.equal(scroll().refreshControl.props.refreshing, true);
  await act(async () => view.unmount());
  const { WalletNavigation } = require(path.join(dir, 'nav.cjs'));
  let managed = 0, backed = 0;
  const onManage = () => { managed++; }, onBack = () => { backed++; };
  await act(async () => { view = create(React.createElement(WalletNavigation, { onManage })); });
  const manageLink = () => view.root.findByProps({ testID: 'wallet-manage' });
  assert.equal(manageLink().props.accessibilityLabel, 'Manage');
  assert.equal(view.root.findByType('Feather').props.name, 'settings');
  await act(async () => manageLink().props.onPress());
  assert.equal(managed, 1);
  f.language = 'de';
  await act(async () => view.update(React.createElement(WalletNavigation, { onManage })));
  assert.equal(manageLink().props.accessibilityLabel, 'Verwalten');
  await act(async () => view.update(React.createElement(WalletNavigation, { onBack })));
  assert.equal(view.root.findAllByProps({ testID: 'wallet-manage' }).length, 0);
  assert.equal(view.root.findByType('Feather').props.name, 'arrow-left');
  assert.match(JSON.stringify(view.toJSON()), /Verwalten/);
  for (const text of view.root.findAllByType('AppText')) assert.equal(text.props.variant, 'small', 'compact contact-style text, no duplicate page title');
  await act(async () => view.root.findByProps({ testID: 'wallet-manage-back' }).props.onPress());
  assert.equal(backed, 1);
  await act(async () => view.unmount());
  const home = await readFile(path.join(root, 'components/WalletHome.tsx'), 'utf8');
  assert.doesNotMatch(home, /WalletRefreshButton|testID="wallet-refresh"|refresh-cw/);
  assert.match(home, /router\.push\('\/wallet-manage'\)/);
  assert.ok(home.indexOf('<WalletNavigation') < home.indexOf('<WalletScrollView'), 'navigation stays above scrolling content');
  assert.doesNotMatch(home, /variant="title"|st\.pill|Stellar \{net\}/, 'no large duplicate title or network badge in header');
  const manage = await readFile(path.join(root, 'app/wallet-manage.tsx'), 'utf8');
  assert.match(manage, /if \(!enabled\) return <Redirect/);
  assert.match(manage, /view="manage"/); assert.match(manage, /management onAddress/);
  assert.doesNotMatch(manage, /variant="title"|Stellar \{network/);
  console.log('PASS wallet pull and navigation: native/browser gesture guards, accessible refresh, fixed compact DE/EN Wallet/Manage rows, gear/back actions, no header network badge or refresh icon. Not signed-iPhone rendering evidence.');
} finally {
  await rm(dir, { recursive: true, force: true });
  delete globalThis.__walletPull;
}
