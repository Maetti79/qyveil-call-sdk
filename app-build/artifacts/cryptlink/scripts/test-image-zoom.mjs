import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const React = require('react'), { act, create } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-zoom-'));
let tree;
try {
  const outfile = path.join(dir, 'zoom.cjs');
  await build({ entryPoints: [fileURLToPath(new URL('../components/ImageMagnifier.tsx', import.meta.url))], bundle: true, platform: 'node', format: 'cjs', outfile,
    plugins: [{ name: 'platform', setup(b) {
      b.onResolve({ filter: /.*/ }, a => {
        if (a.path === 'react' || a.path.startsWith('react/')) return { path: require.resolve(a.path), external: true };
        if (['react-native', '@expo/vector-icons'].includes(a.path)) return { path: a.path, namespace: 'mock' };
      });
      b.onLoad({ filter: /.*/, namespace: 'mock' }, a => ({ contents: a.path === 'react-native'
        ? "export const Modal='Modal',View='View',Pressable='Pressable',Text='Text',Platform={OS:'web',select:x=>x.web??x.default};" : "export const Feather='Icon';" }));
    } }] });
  const { BrowserImageZoom } = require(outfile);
  let closed = 0;
  await act(async () => { tree = create(React.createElement(BrowserImageZoom, { base64: 'AQID', english: true, onClose: () => closed++ })); });
  const area = () => tree.root.findByType('div').props;
  const transform = () => tree.root.findByType('img').props.style.transform;
  const event = (id, x, y) => ({ pointerId: id, clientX: x, clientY: y, currentTarget: { setPointerCapture() {} } });
  await act(async () => { area().onPointerDown(event(1, 0, 0)); area().onPointerDown(event(2, 100, 0)); });
  await act(async () => area().onPointerMove(event(2, 200, 0)));
  assert.match(transform(), /scale\(2\)/, 'two-finger spread zooms');
  await act(async () => area().onPointerUp(event(2, 200, 0)));
  await act(async () => area().onPointerMove(event(1, 20, 10)));
  assert.match(transform(), /translate\(70px, 10px\)/, 'one-finger drag pans zoomed image');
  await act(async () => area().onPointerCancel(event(1, 20, 10)));
  await act(async () => area().onDoubleClick());
  assert.equal(transform(), 'translate(0px, 0px) scale(1)');
  for (let i = 0; i < 8; i++) await act(async () => tree.root.findAllByType('Pressable')[1].props.onPress());
  assert.match(transform(), /scale\(6\)/, 'zoom capped');
  await act(async () => tree.root.findAllByType('Pressable')[2].props.onPress());
  assert.equal(tree.root.findByType('Text').props.children, 'Close');
  assert.equal(closed, 1);
  const native = await readFile(new URL('../modules/cryptlink-guard/ios/CryptLinkPrivacyView.swift', import.meta.url), 'utf8');
  assert.match(native, /func conceal\(\) \{[^}]*imageZoom\?\.revoke\(\); imageZoom = nil/);
  assert.match(native, /func zoomImage[\s\S]*?checkDeadline\(\)[\s\S]*?PrivacySession.safe/);
  assert.match(native, /picture\.image = image; picture\.isHidden = false; content\.text = nil\s*magnifyButton\.isHidden = false/,
    'the displayed native image owns its magnifier, independent of sender/receiver JS flags');
  assert.match(native, /bringSubviewToFront\(magnifyButton\)/, 'magnifier stays above the image');
  assert.match(native, /picture\.isUserInteractionEnabled = true/);
  assert.match(native, /UITapGestureRecognizer\(target: self, action: #selector\(magnifyImage\)\)/,
    'tapping the native image shares the guarded magnifier entry point');
  assert.match(native, /picture\.addGestureRecognizer\(imageTap\)/);
  assert.match(native, /imageTap\.cancelsTouchesInView = true/, 'image tap does not toggle its enclosing message card');
  assert.match(native, /func conceal\(\)[\s\S]*?magnifyButton\.isHidden = true/, 'hide magnifier with protected content');
  assert.match(native, /@objc private func magnifyImage\(\)[\s\S]*?zoomImage\(closeLabel: zoomCloseLabel\)/,
    'native button uses the same deadline-checked zoom entry point');
  const reader = await readFile(new URL('../components/BrowserLabReader.tsx', import.meta.url), 'utf8');
  assert.match(reader, /testID="message-image-open"[\s\S]*?event\.stopPropagation\(\); openImageZoom\(\)/);
  assert.match(reader, /<MagnifyButton english=\{english\} onPress=\{openImageZoom\}/,
    'browser image tap and magnifier use exactly the same guarded action');
  console.log('PASS: real browser pinch, pan, reset, zoom limit and close; native revocation/source guards (not device verification).');
} finally {
  if (tree) await act(async () => tree.unmount());
  await rm(dir, { recursive: true, force: true });
}
