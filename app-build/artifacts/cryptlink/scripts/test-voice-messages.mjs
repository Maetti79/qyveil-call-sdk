// Real AAC attachment crypto and recording UI; mocked microphone/OS, not a device test.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
const require = createRequire(import.meta.url);
const React = require('react');
const { create, act } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-voice-tests-'));
const root = new URL('../', import.meta.url).pathname;
const timers = new Map();
const originalSet = globalThis.setInterval, originalClear = globalThis.clearInterval;
const h = { seconds: 0, recording: false, playing: false, discarded: 0, sent: 0, closed: 0, listeners: new Set() };
globalThis.__voiceTest = h;
let tree;
try {
  const cryptoOut = path.join(dir, 'crypto.cjs');
  await build({ entryPoints: [path.join(root, 'lib/file-attachments/crypto.ts')], outfile: cryptoOut,
    bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent' });
  const { encryptFile, decryptFile, MAX_FILE_BYTES } = require(cryptoOut);
  const binding = { connection: 'a'.repeat(32), message: 'b'.repeat(32), sender: 'c'.repeat(96), recipient: 'd'.repeat(96) };
  // Synthetic bytes, not an AAC encoder/decoder qualification.
  const bytes = new Uint8Array(950000).fill(37);
  const rng = n => new Uint8Array(randomBytes(n));
  const voiceName = '2026-10-25_143052_42s.m4a';
  const sealed = encryptFile(bytes, voiceName, binding, rng, 'audio/mp4');
  assert.equal(sealed.manifest.name, voiceName);
  assert.equal(sealed.manifest.type, 'audio/mp4');
  assert.equal(sealed.ciphertext.length, bytes.length + 16);
  assert.deepEqual(decryptFile(sealed.ciphertext, sealed.manifest, binding), bytes);
  assert.throws(() => decryptFile(sealed.ciphertext, { ...sealed.manifest, type: 'application/octet-stream' }, binding), 'type is authenticated');
  assert.throws(() => decryptFile(sealed.ciphertext, { ...sealed.manifest, name: 'other.m4a' }, binding), 'filename is authenticated');
  assert.throws(() => decryptFile(sealed.ciphertext, sealed.manifest, { ...binding, message: 'e'.repeat(32) }));
  const corrupt = sealed.ciphertext.slice(); corrupt[17] ^= 1;
  assert.throws(() => decryptFile(corrupt, sealed.manifest, binding));
  assert.throws(() => encryptFile(new Uint8Array(MAX_FILE_BYTES + 1), 'voice.m4a', binding, rng, 'audio/mp4'));
  assert.throws(() => encryptFile(bytes, 'voice.m4a', binding, rng, 'audio/unknown'));
  const general = encryptFile(new Uint8Array([1, 2]), 'file.txt', binding, rng);
  assert.equal(general.manifest.type, 'application/octet-stream');
  assert.deepEqual(decryptFile(general.ciphertext, general.manifest, binding), new Uint8Array([1, 2]));

  const recordingOut = path.join(dir, 'recording.cjs');
  await build({ entryPoints: [path.join(root, 'lib/voice-messages/recording.ts')], outfile: recordingOut,
    bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
    plugins: [{ name: 'recording-native', setup(b) {
      b.onResolve({ filter: /^react-native$|^\.\.\/guard$/ }, a => ({ path: a.path, namespace: 'recording-mock' }));
      b.onLoad({ filter: /.*/, namespace: 'recording-mock' }, a => ({ contents: a.path === 'react-native'
        ? `export const Platform={OS:'ios'};`
        : `export const nativePrivacy={voiceVersion:()=>1,stopVoiceRecording:async()=>globalThis.__voiceTest.nativeVoice};` }));
    } }] });
  h.nativeVoice = { base64: 'AA==', name: voiceName, size: 1, duration: 42 };
  assert.equal((await require(recordingOut).stopVoiceRecording()).name, voiceName,
    'recording bridge preserves the timestamp/duration filename');

  const out = path.join(dir, 'modal.cjs');
  const stubs = {
    'react-native': `export const View='View',Modal=p=>p.visible?h.React.createElement('Modal',p,p.children):null;
      export const AppState={currentState:'active',addEventListener:(e,f)=>{h.listeners.add(f);return{remove:()=>h.listeners.delete(f)}}};`,
    '@/components/ui': `export const AppText='Text',Notice='Notice',Action='Action',layout={row:{}};`,
    '@/hooks/useColors': `export const useColors=()=>({foreground:'white',destructive:'red',mutedForeground:'gray',card:'card',border:'border'});`,
    '@/lib/voice-messages/recording': `
      export const voiceAvailable=()=>true;
      export const startVoiceRecording=async()=>{h.recording=true;h.seconds=0};
      export const voiceRecordingStatus=async()=>({seconds:h.seconds,recording:h.recording,playing:h.playing});
      export const stopVoiceRecording=async()=>{h.recording=false;return{base64:'AA==',name:'Qyveil-voice.m4a',size:1,duration:h.seconds,voice:true}};
      export const previewVoiceRecording=async()=>{h.playing=true};
      export const stopVoicePreview=async()=>{h.playing=false};
      export const discardVoiceRecording=async()=>{h.recording=false;h.playing=false;h.discarded++};`,
  };
  h.React = React;
  await build({ entryPoints: [path.join(root, 'components/VoiceRecordingModal.tsx')], outfile: out,
    bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
    plugins: [{ name: 'mocks', setup(b) {
      b.onResolve({ filter: /^react$/ }, () => ({ path: require.resolve('react'), external: true }));
      b.onResolve({ filter: /.*/ }, a => Object.hasOwn(stubs, a.path) ? { path: a.path, namespace: 'mock' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'mock' }, a => ({ contents: 'const h=globalThis.__voiceTest;' + stubs[a.path] }));
    } }] });
  globalThis.setInterval = (fn, ms) => { const id = {}; timers.set(id, { fn, ms }); return id; };
  globalThis.clearInterval = id => timers.delete(id);
  const { VoiceRecordingModal } = require(out);
  const props = { visible: true, onClose: () => { h.closed++; }, onUse: async v => { assert.equal(v.voice, true); h.sent++; }, t: (de, en) => en };
  const render = async () => act(async () => {
    const el = React.createElement(VoiceRecordingModal, props);
    if (tree) tree.update(el); else tree = create(el);
  });
  const find = id => tree.root.findAll(n => n.props.testID === id)[0];
  const content = node => typeof node === 'string' ? node : (node.children ?? []).map(content).join('');
  const tick = async () => act(async () => { for (const value of [...timers.values()]) if (value.ms === 400) await value.fn(); });
  const press = async id => act(async () => { await find(id).props.onPress(); });
  await render();
  assert.equal(h.recording, true);
  h.seconds = 269; await tick();
  assert.ok(!content(find('voice-timer')).includes('-31 s'));
  h.seconds = 270; await tick();
  assert.ok(content(find('voice-timer')).includes('4:30'));
  assert.ok(content(find('voice-timer')).includes('(-30 s)'));
  assert.equal(find('voice-timer').findAll(n => n.type === 'Text')[1].props.style.color, 'red');
  h.seconds = 299; await tick();
  assert.ok(content(find('voice-timer')).includes('(-1 s)'));
  h.seconds = 300; h.recording = false; await tick();
  assert.ok(find('voice-preview')); assert.ok(find('voice-send')); assert.ok(find('voice-rerecord'));
  props.useLabel = 'Use recording'; await render();
  assert.equal(find('voice-send').props.label, 'Use recording');
  await press('voice-preview'); assert.equal(h.playing, true);
  await press('voice-send'); assert.equal(h.sent, 1); assert.equal(h.playing, false); assert.equal(h.closed, 1);
  props.visible = false; await render();
  props.visible = true; await render();
  assert.equal(h.recording, true);
  await act(async () => { for (const callback of h.listeners) callback('background'); });
  assert.equal(h.recording, false);
  assert.ok(h.discarded > 0);

  const native = await readFile(path.join(root, 'modules/cryptlink-guard/ios/QyveilVoiceRecorder.swift'), 'utf8');
  assert.match(native, /self\.recordedAt = Date\(\)/);
  assert.match(native, /dateFormat = "yyyy-MM-dd_HHmmss"/);
  assert.match(native, /formatter\.string\(from: recordedAt\)/);
  assert.match(native, /audio\.duration\)\.rounded\(\)/);
  assert.match(native, /recordedAt = nil/);
  assert.match(native, /kAudioFormatMPEG4AAC/);
  assert.match(native, /record\(forDuration: 300\)/);
  assert.match(native, /FileProtectionType.complete/);
  assert.match(native, /isExcludedFromBackup = true/);
  assert.match(native, /didEnterBackgroundNotification/);
  assert.match(native, /interruptionNotification/);
  const privacy = await readFile(path.join(root, 'modules/cryptlink-guard/ios/CryptLinkPrivacyView.swift'), 'utf8');
  assert.match(privacy, /if !self.voiceOpened \{[\s\S]*?self.voiceOpened = true/);
  assert.match(privacy, /playback.onStart =/);
  assert.match(privacy, /voicePlayback\?\.revoke\(\)/);
  assert.match(privacy, /min\(305, duration \+ 5\)/);
  const send = await readFile(path.join(root, 'components/RatchetScreen.tsx'), 'utf8');
  assert.match(send, /setImage\(value\)/, 'recording is staged as an attachment');
  assert.match(send, /onPress=\{\(\) => void send\(peer\)\}/, 'only the composer action encrypts the staged attachment');
  const handoff = send.slice(send.indexOf('<VoiceRecordingModal'), send.indexOf('{appLock.unlocked && remove'));
  assert.doesNotMatch(handoff, /send\(peer/, 'taking a recording must not auto-send');
  assert.match(send, /sendFields\(opts\)/);
  const transfer = await readFile(path.join(root, 'components/MessageTransferActions.tsx'), 'utf8');
  assert.match(transfer, /if \(image && kind !== 'local'\) return/);
  assert.match(transfer, /isImagePacket\(packet\) && kind !== 'local'/);
  console.log('PASS: voice attachment type/binding/tamper/size; recording countdown, stop, preview, send and background cleanup; native capture/privacy tripwires. Not an iPhone microphone or codec test.');
} finally {
  if (tree) await act(async () => tree.unmount());
  globalThis.setInterval = originalSet; globalThis.clearInterval = originalClear;
  delete globalThis.__voiceTest;
  await rm(dir, { recursive: true, force: true });
}
