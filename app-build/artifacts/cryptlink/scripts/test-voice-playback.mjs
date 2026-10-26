// Real browser playback component with mocked media/DOM; native integration
// tripwires are not AudioToolbox/UIKit execution or physical iPhone evidence.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react');
const { create, act } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const root = new URL('../', import.meta.url).pathname;
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-playback-'));
let tree;
try {
  const helper = path.join(dir, 'helper.cjs');
  await build({ entryPoints: [path.join(root, 'components/browser-voice-waveform.ts')],
    outfile: helper, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent' });
  const { peakBuckets, progressPercent, formatClock, decodePeaks } = require(helper);
  assert.deepEqual(peakBuckets([[0, .25, -.5, 1]], 4), [0, .25, .5, 1]);
  assert.deepEqual(peakBuckets([[0, .5], [1, 0]], 2), [1, .5]);
  assert.deepEqual(peakBuckets([[0, 0]], 2), [0, 0]);
  assert.deepEqual(peakBuckets([], 64), []);
  assert.ok(peakBuckets([[NaN, Infinity, -.5]], NaN).every(Number.isFinite));
  assert.equal(peakBuckets([[1]], 999).length, 128);
  for (const [at, duration, expected] of [[5, 10, 50], [-1, 10, 0], [11, 10, 100], [NaN, 10, 0], [5, 0, 0]]) {
    assert.equal(progressPercent(at, duration), expected);
  }
  assert.equal(formatClock(300), '5:00');
  assert.equal(formatClock(61.9), '1:01');
  let closed = 0;
  const pcm = new Float32Array([0, .25, -.5, 1]);
  globalThis.AudioContext = class {
    async decodeAudioData(buffer) {
      // Real browser behavior: decodeAudioData detaches its input ArrayBuffer.
      structuredClone(buffer, { transfer: [buffer] });
      return { numberOfChannels: 1, getChannelData: () => pcm };
    }
    async close() { closed++; }
  };
  const input = new Uint8Array([1, 2, 3]);
  assert.equal((await decodePeaks(input)).length, 64);
  assert.ok(input.every(v => v === 0));
  assert.ok(pcm.every(v => v === 0));
  assert.equal(closed, 1);
  globalThis.AudioContext = class {
    async decodeAudioData() { throw new Error('unsupported audio'); }
    async close() { closed++; }
  };
  assert.equal(await decodePeaks(new Uint8Array([1])), null);
  assert.equal(closed, 2);
  delete globalThis.AudioContext;
  const unsupported = new Uint8Array([1]);
  assert.equal(await decodePeaks(unsupported), null);
  assert.equal(unsupported[0], 0);

  globalThis.document = { hidden: false };
  const h = { React, qualified: 0, closed: 0 };
  globalThis.__voicePlayback = h;
  const out = path.join(dir, 'component.cjs');
  const stubs = {
    'react-native': `export const View='View',Pressable='Pressable';export const Modal=p=>p.visible?h.React.createElement('Modal',p,p.children):null;`,
    '@expo/vector-icons': `export const Feather='Icon';`,
    './ui': `export const AppText='Text',Action='Action',Notice='Notice';`,
    '@/hooks/useColors': `export const useColors=()=>({primary:'#5BFF45',receive:'#6CB6FF',background:'#000000',card:'#080D08',border:'#333'});`,
  };
  await build({ entryPoints: [path.join(root, 'components/BrowserVoicePlayback.tsx')],
    outfile: out, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
    plugins: [{ name: 'playback-fixtures', setup(b) {
      b.onResolve({ filter: /^react$/ }, () => ({ path: require.resolve('react'), external: true }));
      b.onResolve({ filter: /.*/ }, a => Object.hasOwn(stubs, a.path) ? { path: a.path, namespace: 'mock' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'mock' }, a => ({ contents: 'const h=globalThis.__voicePlayback;' + stubs[a.path] }));
    } }] });
  const { BrowserVoicePlayback } = require(out);
  let node;
  const player = { currentTime: 0, duration: 20, paused: true, ended: false, seeking: false,
    async play() { this.paused = false; this.ended = false; node().props.onPlay(); },
    pause() { this.paused = true; node().props.onPause(); },
    removeAttribute() {}, load() {} };
  const props = { data: 'AA==', english: true, tone: 'receive', onOpen: () => true,
    onClose: () => h.closed++, onQualified: () => h.qualified++ };
  await act(async () => { tree = create(React.createElement(BrowserVoicePlayback, props),
    { createNodeMock: element => element.type === 'audio' ? player : null }); });
  const button = id => tree.root.findByProps({ testID: id });
  await act(async () => button('voice-playback-open').props.onPress());
  node = () => tree.root.findByType('audio');
  await act(async () => node().props.onLoadedMetadata());
  assert.equal(player.paused, true, 'opening does not autoplay');
  assert.equal(node().props.controls, false);
  await act(async () => button('voice-playback-toggle').props.onPress());
  assert.equal(player.paused, false);
  await act(async () => button('voice-playback-toggle').props.onPress());
  assert.equal(player.paused, true);
  await act(async () => button('voice-playback-fwd10').props.onPress());
  assert.equal(player.currentTime, 10);
  assert.equal(tree.root.findByProps({ accessibilityRole: 'progressbar' }).props.accessibilityValue.now, 50);
  await act(async () => button('voice-playback-fwd10').props.onPress());
  assert.equal(player.currentTime, 20);
  await act(async () => button('voice-playback-fwd10').props.onPress());
  assert.equal(player.currentTime, 20, 'forward clamps to duration');
  await act(async () => { player.ended = true; node().props.onEnded(); });
  assert.equal(h.qualified, 0, 'skipping to the end cannot consume one-time audio');
  await act(async () => button('voice-playback-back10').props.onPress());
  assert.equal(player.currentTime, 10);
  await act(async () => button('voice-playback-start').props.onPress());
  assert.equal(player.currentTime, 0);
  await act(async () => button('voice-playback-back10').props.onPress());
  assert.equal(player.currentTime, 0, 'rewind clamps to zero');
  assert.equal(button('voice-playback-toggle').props.style({ pressed: false }).backgroundColor, '#6CB6FF');
  await act(async () => tree.update(React.createElement(BrowserVoicePlayback, { ...props, tone: undefined, english: false })));
  assert.equal(button('voice-playback-toggle').props.style({ pressed: false }).backgroundColor, '#5BFF45');
  assert.ok(tree.root.findAllByProps({ accessibilityLabel: '10 Sekunden zurück' }).length);
  await act(async () => button('voice-playback-close').props.onPress());
  assert.equal(h.closed, 1);

  const native = await readFile(path.join(root, 'modules/cryptlink-guard/ios/QyveilVoicePlayback.swift'), 'utf8');
  for (const symbol of ['backward.end.fill', 'gobackward.10', 'goforward.10', 'pause.fill', 'play.fill']) {
    assert.ok(native.includes(symbol));
  }
  assert.match(native, /coverage\?\.discontinuity\(position: target/);
  assert.match(native, /waveformTask\?\.cancel\(\); waveformTask = nil; waveform\.clear\(\)/);
  assert.match(native, /player\.currentTime \/ player\.duration|position \/ player\.duration/);
  const peaks = await readFile(path.join(root, 'modules/cryptlink-guard/ios/QyveilVoiceWaveform.swift'), 'utf8');
  assert.match(peaks, /AudioFileOpenWithCallbacks/);
  assert.match(peaks, /ExtAudioFileRead/);
  assert.match(peaks, /while !cancelled && offset < frameLimit/);
  assert.match(peaks, /AudioFileClose\(file\)/);
  assert.match(peaks, /ExtAudioFileDispose\(decoded\)/);
  assert.match(peaks, /context\.clip/);
  assert.ok(!peaks.includes('write(to:'));
  console.log('PASS: real peak buckets, detached decode cleanup, colours, playback/pause/start/±10s, bounds and seek-without-consumption; native source integration. Not UIKit/codec/device evidence.');
} finally {
  if (tree) await act(async () => tree.unmount());
  delete globalThis.__voicePlayback; delete globalThis.AudioContext; delete globalThis.document;
  await rm(dir, { recursive: true, force: true });
}
