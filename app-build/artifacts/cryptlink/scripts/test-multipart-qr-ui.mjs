// Component-level checks with mocked hardware, not a camera or signed-device test.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react');
const { create, act } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const root = path.resolve(import.meta.dirname, '..');
const temp = await mkdtemp(path.join(tmpdir(), 'qyveil-qr-ui-'));
const listeners = new Map();
let permission = { granted: true };
let resolvePermission;
const intervals = new Set();
const originalSetInterval = globalThis.setInterval, originalClearInterval = globalThis.clearInterval;
globalThis.setInterval = fn => { intervals.add(fn); return fn; };
globalThis.clearInterval = fn => intervals.delete(fn);
globalThis.__qrTest = {
  React, listeners,
  permission: () => permission,
  request: () => new Promise(resolve => { resolvePermission = resolve; }),
};
let tree;
try {
  const output = path.join(temp, 'ui.cjs');
  await build({
    entryPoints: [path.join(root, 'components/qualification/MultipartQrLab.tsx')],
    outfile: output, bundle: true, platform: 'node', format: 'cjs',
    plugins: [{
      name: 'hardware-stubs',
      setup(b) {
        b.onResolve({ filter: /^react$/ }, () => ({ path: require.resolve('react'), external: true }));
        b.onResolve({ filter: /^(react-native|@expo\/vector-icons|expo-camera|expo-router|expo-crypto|react-native-qrcode-svg|react-native-safe-area-context)$/ },
          args => ({ path: args.path, namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path: name }) => {
          const common = 'const t=globalThis.__qrTest;';
          const modules = {
            'react-native': `${common}
              export const AppState={currentState:'active',addEventListener:(event,fn)=>{t.listeners.set(event,fn);return{remove:()=>t.listeners.delete(event)}}};
              export const Platform={OS:'ios'}; export const PixelRatio={get:()=>3};
              export const Pressable='Pressable',ScrollView='ScrollView',Text='Text',View='View';
              export const StyleSheet={create:x=>x}; export const useColorScheme=()=> 'light';`,
            '@expo/vector-icons': `export const Feather='Feather';`,
            'expo-camera': `${common} export const CameraView='CameraView'; export const useCameraPermissions=()=>[t.permission(),t.request];`,
            'expo-router': `${common} export const useFocusEffect=fn=>t.React.useEffect(fn,[fn]);`,
            'expo-crypto': 'export const getRandomBytes=n=>new Uint8Array(n).fill(17);',
            'react-native-qrcode-svg': `export default 'QRCode';`,
            'react-native-safe-area-context': 'export const useSafeAreaInsets=()=>({top:0,bottom:0});',
          };
          return { contents: modules[name], loader: 'js' };
        });
      },
    }],
  });
  const { MultipartQrLab } = require(output);
  await act(async () => { tree = create(React.createElement(MultipartQrLab)); });
  const find = id => tree.root.findAll(n => n.type === 'Pressable' && n.props.testID === id)[0];
  const tap = async id => {
    const button = find(id); assert.ok(button, `missing ${id}`);
    await act(async () => { button.props.onPress(); });
  };
  const camera = () => tree.root.findByType('CameraView');
  const scan = async data => { await act(async () => camera().props.onBarcodeScanned({ data })); };
  const emit = async state => { await act(async () => listeners.get('change')(state)); };
  await tap('qr-lab-send');
  const first = tree.root.findByType('QRCode').props.value;
  assert.match(first, /^qvmls:1:65100:kp:[a-f0-9]{32}:/);
  assert.equal(tree.root.findByType('QRCode').props.ecl, 'M');
  assert.equal(tree.root.findByType('QRCode').props.size, 232);
  await tap('qr-lab-next');
  const second = tree.root.findByType('QRCode').props.value;
  await tap('qr-lab-part-1');
  assert.equal(tree.root.findByType('QRCode').props.value, first);
  await tap('qr-lab-scan');
  await scan(second);
  const text = JSON.stringify(tree.toJSON());
  assert.match(text, /Fehlend: 1, 3, 4, 5/, 'indices are already one-based');
  await scan(second);
  assert.match(JSON.stringify(tree.toJSON()), /Wiederholung erkannt/);
  const lateCallback = camera().props.onBarcodeScanned;
  await emit('inactive');
  assert.equal(tree.root.findAllByType('CameraView').length, 0);
  await act(async () => lateCallback({ data: first }));
  assert.doesNotMatch(JSON.stringify(tree.toJSON()), /Fehlend:/);
  await emit('active');
  await tap('qr-lab-scan');
  const mountedCamera = camera();
  await act(async () => { for (const tick of intervals) tick(); });
  assert.equal(camera(), mountedCamera, 'clock tick must not remount the camera');
  await scan('bad frame');
  assert.match(JSON.stringify(tree.toJSON()), /Unsupported|Invalid/);
  await tap('qr-lab-stop');
  assert.doesNotMatch(JSON.stringify(tree.toJSON()), /Invalid/);
  permission = { granted: false, canAskAgain: true };
  await act(async () => { for (const tick of intervals) tick(); });
  await tap('qr-lab-scan');
  await tap('qr-lab-abort');
  await act(async () => resolvePermission({ granted: true }));
  assert.equal(tree.root.findAllByType('CameraView').length, 0,
    'late permission grant must not restart cancelled scanner');
  await act(async () => tree.unmount()); tree = null;
  assert.equal(intervals.size, 0);
  console.log('PASS: sender selection, 128-bit IDs, QR settings, missing indices, repeats, stable camera, inactive cleanup, late scan and permission callbacks, stop/error cleanup, unmount.');
  console.log('Mocked component evidence only; no real camera, permissions or iPhone claim.');
} finally {
  if (tree) await act(async () => tree.unmount());
  globalThis.setInterval = originalSetInterval; globalThis.clearInterval = originalClearInterval;
  delete globalThis.__qrTest;
  await rm(temp, { recursive: true, force: true });
}
