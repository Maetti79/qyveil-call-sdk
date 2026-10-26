// Real dock with mocked OS/layout: not physical iPhone evidence.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react');
const { create, act } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const state = { glass: false, keyboard: false, os: 'ios', tabsHidden: false };
globalThis.__dockTest = state;
const temp = await mkdtemp(path.join(tmpdir(), 'qyveil-dock-'));
let tree;
try {
  const stubs = {
    'react-native': `export const View='View',Platform={get OS(){return s.os}};`,
    'react-native-keyboard-controller': `export const KeyboardAvoidingView='KeyboardAvoidingView',useKeyboardState=f=>f({isVisible:s.keyboard});`,
    'react-native-safe-area-context': `export const useSafeAreaInsets=()=>({bottom:34});`,
    'expo-glass-effect': `export const isLiquidGlassAvailable=()=>s.glass;`,
    '@/components/KeyboardAwareScrollViewCompat': `export const KeyboardAwareScrollViewCompat='ScrollView';`,
    '@/hooks/useColors': `export const useColors=()=>({border:'border',background:'background'});`,
    '@/providers/ConversationTabsProvider': `export const useConversationTabs=()=>({hidden:s.tabsHidden});`,
  };
  const outfile = path.join(temp, 'dock.cjs');
  await build({
    entryPoints: [new URL('../components/ConversationDock.tsx', import.meta.url).pathname],
    outfile, bundle: true, platform: 'node', format: 'cjs',
    plugins: [{ name: 'mocks', setup(b) {
      b.onResolve({ filter: /^react$/ }, () => ({ path: require.resolve('react'), external: true }));
      b.onResolve({ filter: /.*/ }, a => Object.hasOwn(stubs, a.path) ? { path: a.path, namespace: 'mock' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'mock' }, a => ({ contents: 'const s=globalThis.__dockTest;' + stubs[a.path] }));
    } }],
  });
  const { ConversationDock } = require(outfile);
  const check = async (home, expected) => {
    await act(async () => {
      const element = React.createElement(ConversationDock, { home, composer: React.createElement('Composer') }, React.createElement('History'));
      if (tree) tree.update(element); else tree = create(element);
    });
    const scroll = tree.root.findAll(n => n.type === 'ScrollView')[0];
    assert.equal(scroll.props.contentContainerStyle.paddingBottom, expected);
  };
  await check(false, 46);
  await check(true, 126);
  state.glass = true;
  await check(true, 12);
  state.tabsHidden = true;
  await check(true, 46);
  state.tabsHidden = false;
  await check(false, 46);
  state.os = 'web';
  await check(true, 126);
  state.os = 'ios';
  state.keyboard = true;
  await check(true, 12);
  state.glass = false;
  await check(true, 12);
  console.log('PASS: native glass tabs avoid duplicate spacing; classic, standalone and keyboard clearance preserved.');
} finally {
  if (tree) await act(async () => tree.unmount());
  delete globalThis.__dockTest;
  await rm(temp, { recursive: true, force: true });
}
