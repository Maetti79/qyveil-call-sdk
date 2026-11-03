import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react');
const { act, create } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const temp = await mkdtemp(path.join(tmpdir(), 'qyveil-reading-settings-'));
const root = new URL('../', import.meta.url).pathname;
const stubs = {
  'react-native': "export const View='View',Pressable='Pressable',Switch='Switch';",
  '@expo/vector-icons': "export const Feather='Feather';",
  '@/hooks/useColors': "export const useColors=()=>({});",
  './ui': "export const AppText='Text';",
};
let tree;
try {
  const output = path.join(temp, 'settings.cjs');
  await build({
    entryPoints: [path.join(root, 'components/ReadingDurationSettings.tsx')],
    outfile: output, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
    plugins: [{ name: 'platform-fixtures', setup(b) {
      b.onResolve({ filter: /^react(?:\/.*)?$/ }, args => ({ path: require.resolve(args.path), external: true }));
      b.onResolve({ filter: /.*/ }, args => args.path in stubs ? { path: args.path, namespace: 'fixture' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: stubs[args.path], loader: 'js' }));
    } }],
  });
  const { ReadingDurationSettings, readingDurations } = require(output);
  assert.deepEqual(readingDurations, [1, 2, 5, 10, 15, 30, 60, 120, 300]);
  function Harness({ english = false, disabled = false, automaticAvailable = true }) {
    const [value, setValue] = React.useState(15);
    return React.createElement(ReadingDurationSettings, { value, onChange: setValue, english, disabled, automaticAvailable });
  }
  const get = id => tree.root.findAllByProps({ testID: id }).find(node => typeof node.type === 'string');
  await act(async () => { tree = create(React.createElement(Harness)); });
  for (const seconds of readingDurations) {
    await act(async () => get('reading-duration-dropdown').props.onPress());
    assert.equal(get(`reading-duration-${seconds}`).props.accessibilityRole, 'radio');
    await act(async () => get(`reading-duration-${seconds}`).props.onPress());
    assert.equal(tree.root.findByType(ReadingDurationSettings).props.value, seconds);
    assert.equal(get(`reading-duration-${seconds}`), undefined, 'Selection closes the dropdown');
  }
  await act(async () => get('reading-duration-toggle').props.onValueChange(false));
  assert.equal(tree.root.findByType(ReadingDurationSettings).props.value, 0);
  assert.equal(get('reading-duration-dropdown'), undefined);
  await act(async () => get('reading-duration-toggle').props.onValueChange(true));
  assert.equal(tree.root.findByType(ReadingDurationSettings).props.value, 300, 'Restore selected duration after switching back on');
  await act(async () => tree.update(React.createElement(Harness, { english: true, disabled: true })));
  assert.equal(get('reading-duration-toggle').props.accessibilityLabel, 'Display duration');
  assert.equal(get('reading-duration-toggle').props.disabled, true);
  assert.equal(get('reading-duration-dropdown').props.disabled, true);
  await act(async () => tree.update(React.createElement(Harness, { automaticAvailable: false })));
  assert.equal(get('reading-duration-toggle').props.disabled, true, 'Unavailable automatic mode must stay blocked');
  const swift = await readFile(path.join(root, 'modules/cryptlink-guard/ios/CryptLinkPrivacyModule.swift'), 'utf8');
  assert.ok(swift.includes('(0...300).contains(seconds)'));
  assert.ok(swift.includes('(1...300).contains(seconds)'));
  console.log('PASS: duration toggle, all nine choices, language, disabled states and native timer bounds.');
} finally {
  if (tree) await act(async () => tree.unmount());
  await rm(temp, { recursive: true, force: true });
}
