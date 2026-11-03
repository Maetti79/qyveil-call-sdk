import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react');
const { create, act } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const root = new URL('../', import.meta.url).pathname;
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-map-preview-'));
const h = { stored: false, writes: [], os: 'ios', language: 'en', fail: false };
globalThis.__mapPreviewTest = h;
let tree;
try {
  const output = path.join(dir, 'settings.cjs');
  const fixtures = {
    'react-native': `const React=require('react');export const Platform={get OS(){return globalThis.__mapPreviewTest.os}};
      export const View=p=>React.createElement('View',p,p.children);
      export const Switch=p=>React.createElement('Switch',p);`,
    '@/lib/guard': `const h=globalThis.__mapPreviewTest;export const nativePrivacy={
      mapPreviewVersion:()=>1,getMapPreview:async()=>h.stored,
      setMapPreview:async value=>{if(h.fail)throw Error('save failed');h.writes.push(value);h.stored=value;return value;}};`,
    '@/providers/LanguageProvider': `export const useLanguage=()=>({language:globalThis.__mapPreviewTest.language});`,
    '@/hooks/useColors': `export const useColors=()=>({border:'#222',primary:'#5bff45'});`,
    './ui': `const React=require('react');export const AppText=p=>React.createElement('Text',p,p.children);
      export const Card=p=>React.createElement('Card',p,p.children);
      export const Notice=p=>React.createElement('Notice',p,p.children);`,
  };
  await build({ entryPoints: [path.join(root, 'components/MapPreviewSettings.tsx')], outfile: output,
    bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
    nodePaths: [path.resolve('node_modules')], plugins: [{ name: 'maps-fixture', setup(b) {
      b.onResolve({ filter: /.*/ }, args => args.path === 'react'
        ? { path: require.resolve('react'), external: true }
        : fixtures[args.path] ? { path: args.path, namespace: 'fixture' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: fixtures[args.path], loader: 'js', resolveDir: root }));
    } }] });
  const { MapPreviewSettings } = require(output);
  const mount = async () => { await act(async () => { tree = create(React.createElement(MapPreviewSettings)); }); };
  const toggle = () => tree.root.findByType('Switch');
  await mount();
  assert.equal(toggle().props.value, false);
  assert.equal(h.writes.length, 0, 'merely visiting Settings never enables a map');
  assert.match(JSON.stringify(tree.toJSON()), /IP address/);
  await act(async () => toggle().props.onValueChange(true));
  assert.equal(toggle().props.value, true);
  await act(async () => tree.unmount());
  await mount();
  assert.equal(toggle().props.value, true, 'native preference is restored');
  await act(async () => toggle().props.onValueChange(false));
  assert.deepEqual(h.writes, [true, false]);
  h.language = 'de';
  await act(async () => tree.update(React.createElement(MapPreviewSettings)));
  assert.match(JSON.stringify(tree.toJSON()), /Kartenvorschau/);
  assert.match(JSON.stringify(tree.toJSON()), /IP-Adresse/);
  h.fail = true;
  await act(async () => toggle().props.onValueChange(true));
  assert.equal(toggle().props.value, false, 'save failure cannot silently opt in');
  assert.match(JSON.stringify(tree.toJSON()), /konnte nicht/);
  await act(async () => tree.unmount());
  h.os = 'web'; h.fail = false; h.stored = false;
  await mount();
  assert.equal(toggle().props.disabled, true, 'browser does not pretend to supply MapKit');
  const native = await readFile(path.join(root, 'modules/cryptlink-guard/ios/CryptLinkPrivacyView.swift'), 'utf8');
  const refresh = native.slice(native.indexOf('func refreshMapPreview()'));
  assert.ok(refresh.indexOf('UserDefaults.standard.bool') < refresh.indexOf('MKMapView(frame:'));
  assert.match(refresh, /deadline != nil, PrivacySession.safe, window != nil/);
  assert.match(refresh, /latitude.isFinite, longitude.isFinite, abs\(latitude\) <= 90, abs\(longitude\) <= 180/);
  assert.match(refresh, /map.showsUserLocation = false/);
  assert.match(refresh, /map.addAnnotation\(pin\)/);
  const conceal = native.match(/func conceal\(\) \{([\s\S]*?)\n  \}/)?.[1];
  assert.ok(conceal, 'native conceal method exists');
  assert.match(conceal, /clearMapPreview\(\)/, 'concealing content must revoke the map preview');
  assert.match(native, /checkDeadline\(\)\s*refreshMapPreview\(\)/);
  const bridge = await readFile(path.join(root, 'modules/cryptlink-guard/ios/CryptLinkPrivacyModule.swift'), 'utf8');
  assert.match(bridge, /for view in PrivacySession.views.allObjects \{ view.refreshMapPreview\(\) \}/);
  console.log('PASS: Map preview defaults off, restores preference, DE/EN disclosure, opt-in/out, failure and browser boundary; native visibility/consent/range/pin/cleanup source contracts. Not MapKit network or iPhone evidence.');
} finally {
  if (tree) await act(async () => tree.unmount());
  delete globalThis.__mapPreviewTest;
  await rm(dir, { recursive: true, force: true });
}
