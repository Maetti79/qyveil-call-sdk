// AutoGrowInput + Encrypt composer layout. Mocked react-native; not an iPhone test.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react');
const { create, act } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.__autoGrowReact = React;
globalThis.__autoGrowFontScale = 1;
const root = path.resolve(new URL('..', import.meta.url).pathname);
const temp = await mkdtemp(path.join(root, 'node_modules', '.qyveil-autogrow-'));
const stubs = {
  'react-native': `const R = globalThis.__autoGrowReact;
    export const Platform = { OS: 'ios', select: o => o.ios ?? o.default };
    export const View = 'View';
    export const useWindowDimensions = () => ({ fontScale: globalThis.__autoGrowFontScale });`,
  '@/components/LocalizedTextInput': `const R = globalThis.__autoGrowReact;
    export function TextInput(p) { return R.createElement('TextInput', p); }`,
};
try {
  const out = path.join(temp, 'bundle.cjs');
  await build({ entryPoints: [path.join(root, 'components/AutoGrowInput.tsx')], bundle: true, format: 'cjs', platform: 'node',
    outfile: out, jsx: 'automatic', external: ['react', 'react/jsx-runtime'], logLevel: 'silent',
    plugins: [{ name: 'stubs', setup(b) {
      b.onResolve({ filter: /^(react-native|@\/components\/LocalizedTextInput)$/ }, a => ({ path: a.path, namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, a => ({ contents: stubs[a.path], loader: 'js' }));
    } }] });
  const { AutoGrowInput } = require(out);
  let tree;
  const render = async (value, extra = {}) => act(async () => {
    const node = React.createElement(AutoGrowInput, { testID: 'pair-text', maxLength: 700, value, ...extra });
    if (tree) tree.update(node); else tree = create(node);
  });
  await render('');
  const input = () => tree.root.find(n => n.type === 'TextInput');
  const height = () => Object.assign({}, ...[input().props.style].flat(9).filter(Boolean)).height;
  const size = h => act(async () => input().props.onContentSizeChange({ nativeEvent: { contentSize: { width: 200, height: h } } }));
  const one = 23; // shared body role
  assert.equal(height(), one, 'starts as a single line');
  assert.equal(input().props.multiline, true, 'line breaks allowed');
  assert.equal(input().props.scrollEnabled, false);
  assert.equal(input().props.maxLength, 700);
  assert.equal(input().props.testID, 'pair-text');
  assert.equal(input().props.onSubmitEditing, undefined, 'Enter never submits');
  assert.equal(input().props.submitBehavior, 'newline');
  await render('Two lines\nof text');
  await size(44); assert.equal(height(), 44, 'grows to two lines without double-counting native padding');
  await size(88); assert.equal(height(), 88); assert.equal(input().props.scrollEnabled, false);
  await size(500); assert.equal(height(), one * 4, 'capped at four lines');
  assert.equal(input().props.scrollEnabled, true, 'scrolls beyond the cap');
  await size(44); assert.equal(height(), 44, 'shrinks when text is removed');
  await size(500);
  await render(''); assert.equal(height(), one, 'clearing resets even before a native size event');
  assert.equal(input().props.scrollEnabled, false);
  globalThis.__autoGrowFontScale = 1.5;
  await render('Large text'); await size(1000);
  assert.equal(height(), one * 6, 'cap follows accessibility font size');
  await render('', { allowFontScaling: false }); assert.equal(height(), one);
  await size(NaN); assert.equal(height(), one, 'invalid layout measurement is ignored');
  await act(async () => tree.unmount());

  const src = await readFile(path.join(root, 'components/RatchetScreen.tsx'), 'utf8');
  const capsule = src.slice(src.indexOf('pair-composer-capsule'), src.indexOf('pair-text-remaining'));
  assert.match(capsule, /alignItems: 'flex-end'/, 'attachment and send are bottom-aligned');
  assert.ok(capsule.indexOf('<LocationAttachment') < capsule.indexOf('testID="pair-text"') && capsule.indexOf('testID="pair-text"') < capsule.indexOf('testID="pair-send"'), 'attachment, input, send order');
  assert.match(capsule, /maxLength=\{700\}/);
  assert.match(capsule, /accessibilityLabel=\{t\('Verschlüsseln', 'Encrypt'\)\}/, 'send keeps its Encrypt name');
  assert.match(capsule, /onPress=\{\(\) => void send\(peer\)\}/, 'plane uses existing send(peer)');
  assert.match(src, /image \? <ComposerAttachment/);
  assert.match(src, /testID="pair-send-controls"[\s\S]*?minHeight: COMPOSER_CONTROL_HEIGHT/);
  assert.doesNotMatch(capsule, /onSubmitEditing|blurOnSubmit/);
  const kit = await readFile(path.join(root, 'components/pairing/kit.tsx'), 'utf8');
  assert.match(kit, /testID=\{`\$\{testID\}-controls`\}[\s\S]*?minHeight: onSubmit \? COMPOSER_CONTROL_HEIGHT/);
  const rx = kit.slice(kit.indexOf('-capsule`}'), kit.indexOf('</View> : <TextInput'));
  assert.ok(rx.indexOf('-paste`}') < rx.indexOf('<AutoGrowInput') && rx.indexOf('<AutoGrowInput') < rx.indexOf('-submit`}'), 'paste, input, decrypt order');
  assert.match(rx, /alignItems: 'flex-end'/); assert.match(rx, /maxLength=\{MAX_LAB_LINK\}/); assert.match(rx, /onPress=\{\(\) => void paste\(\)\}/);
  assert.match(rx, /disabled=\{submitOff\} onPress=\{onSubmit\}/); assert.match(kit, /submitOff = !!disabled \|\| !value\.trim\(\)/);
  assert.match(kit, /\{methods\.qr && \(!scanning \? <Chip testID=\{`\$\{testID\}-scan`\}/, 'scan stays below');
  const recv = src.slice(src.indexOf('pair-receive-panel'), src.indexOf('pair-import-status'));
  assert.match(recv, /onSubmit=\{\(\) => void openMsg\(peer\)\}/); assert.doesNotMatch(recv, /remaining/);
  console.log('auto-grow input: ok');
} finally {
  await rm(temp, { recursive: true, force: true });
  delete globalThis.__autoGrowReact;
  delete globalThis.__autoGrowFontScale;
}
