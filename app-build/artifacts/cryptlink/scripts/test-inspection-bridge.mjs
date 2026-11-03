import assert from 'node:assert/strict';
import { build } from 'esbuild';
const state = globalThis.__inspectionBridge = { supported: false, browser: false, calls: [], value: {
  protection_version: 1, one_time: true, password_protected: true, tap_required: true,
} };
const stubs = {
  './capture-preferences': `export const capturePreferences={protectedReadsAllowed:()=>true};`,
  'react-native': `export const Platform={OS:'ios'};`,
  'expo': `const s=globalThis.__inspectionBridge;export const requireOptionalNativeModule=()=>({
    ratchetVersion:()=>3,messageProtectionInspectionVersion:()=>s.supported?1:0,
    ratchetRequest:async raw=>{s.calls.push(JSON.parse(raw));return JSON.stringify(s.value)}
  });`,
  './reading': `export const watchRead=()=>{};`,
  './browser-ratchet': `const s=globalThis.__inspectionBridge;export const browserLabAvailable=false,
    browserRequest=async()=>{throw Error('unexpected browser fallback')},eraseBrowserLab=async()=>{};`,
  './transport/inbox': `export const inboxAvailable=false,enqueueCiphertext=()=>{},removeCiphertext=()=>{},clearCiphertext=()=>{};`,
  './transport/import-inbox': `export const inboxImporter=()=>()=>{};`,
  './image-attachments/packet': `export const isImagePacket=()=>false,parseImagePacket=()=>{};`,
  './image-attachments/store': `export const receiveImagePacket=()=>{},imageMessageIds=()=>[],removeImages=()=>{},removeMessageImages=async()=>{};`,
  './transport/service': `export const retireTransport=()=>{};`,
};
const output = await build({
  entryPoints: [new URL('../lib/ratchet-lab.ts', import.meta.url).pathname], bundle: true, platform: 'node', format: 'cjs', write: false,
  plugins: [{ name: 'bridge', setup(b) {
    b.onResolve({ filter: /.*/ }, a => a.path in stubs ? { path: a.path, namespace: 'fixture' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ contents: stubs[a.path], loader: 'js' }));
  } }],
});
const module = { exports: {} };
new Function('module', 'exports', output.outputFiles[0].text)(module, module.exports);
const { labInspect } = module.exports;
await assert.rejects(labInspect('id', 'receipt'), /New iPhone build/);
assert.deepEqual(state.calls, [], 'older adapter cannot invoke generic Read as fallback');
state.supported = true;
assert.deepEqual(await labInspect('id', 'receipt'), state.value);
assert.deepEqual(state.calls, [{ operation: 'Inspect', id: 'id', receipt: 'receipt' }]);
const valid = state.value;
for (const value of [
  { ...valid, protection_version: 2 }, { ...valid, text: 'must never reach UI' },
  { ...valid, history_message: true },
  { ...valid, one_time: 'true' }, { ...valid, tap_required: false }, { password_required: true },
]) {
  state.value = value;
  await assert.rejects(labInspect('id', 'receipt'), /Unconfirmed/);
}
console.log('PASS: native inspection capability gate, metadata-only request and strict response allowlist; unsupported adapters never fall back to Read.');
