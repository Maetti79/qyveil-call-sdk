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
  const h = { React, qualified: 0, closed: 0, palette: {
    primary: '#7FD3C9', receive: '#8DB8F0', primaryForeground: '#06231F',
    receiveForeground: '#0A1E38', icon: '#D8E3ED', foreground: '#EEF2F7',
    secondary: '#15304F', mutedForeground: '#A9B8CC',
  } };
  globalThis.__voicePlayback = h;
  const out = path.join(dir, 'component.cjs');
  const stubs = {
    'react-native': `export const View='View',Pressable='Pressable';export const Modal=p=>p.visible?h.React.createElement('Modal',p,p.children):null;`,
    '@expo/vector-icons': `export const Feather='Icon';`,
    './ui': `export const AppText='Text',Action='Action',Notice='Notice';`,
    '@/hooks/useColors': `export const useColors=()=>h.palette;`,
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
  let starts = 0;
  const props = { data: 'AA==', english: true, tone: 'receive', onOpen: () => { starts++; return true; },
    onClose: () => h.closed++, onQualified: () => h.qualified++ };
  await act(async () => { tree = create(React.createElement(BrowserVoicePlayback, props),
    { createNodeMock: element => element.type === 'audio' ? player : null }); });
  const button = id => {
    const node = tree.root.findByProps({ testID: id });
    return { ...node, props: { ...node.props, onPress: () => node.props.onPress({ stopPropagation() {} }) } };
  };
  assert.equal(tree.root.findAllByProps({ testID: 'voice-playback-inline' }).length, 1);
  assert.equal(tree.root.findAllByProps({ testID: 'voice-playback-open' }).length, 0);
  node = () => tree.root.findByType('audio');
  await act(async () => node().props.onLoadedMetadata());
  assert.equal(player.paused, true, 'opening does not autoplay');
  assert.equal(node().props.controls, false);
  await act(async () => button('voice-playback-toggle').props.onPress());
  assert.equal(player.paused, false);
  await act(async () => button('voice-playback-toggle').props.onPress());
  assert.equal(player.paused, true);
  await act(async () => button('voice-playback-toggle').props.onPress());
  assert.equal(starts, 1, 'pause and resume do not renew the viewing lease');
  await act(async () => button('voice-playback-toggle').props.onPress());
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
  assert.equal(button('voice-playback-toggle').props.style({ pressed: false }).backgroundColor, '#8DB8F0');
  assert.deepEqual(tree.root.findAllByType('Icon').map(icon => icon.props.color), ['#D8E3ED', '#D8E3ED', '#0A1E38', '#D8E3ED']);
  await act(async () => tree.update(React.createElement(BrowserVoicePlayback, { ...props, tone: undefined, english: false })));
  assert.equal(button('voice-playback-toggle').props.style({ pressed: false }).backgroundColor, '#7FD3C9');
  h.palette = { ...h.palette, primary: '#4D5E4C', receive: '#3F5A7A',
    primaryForeground: '#F9F5EA', receiveForeground: '#F9F5EA', icon: '#72532F' };
  await act(async () => tree.update(React.createElement(BrowserVoicePlayback, { ...props, english: false })));
  assert.equal(button('voice-playback-toggle').props.style({ pressed: false }).backgroundColor, '#3F5A7A');
  assert.deepEqual(tree.root.findAllByType('Icon').map(icon => icon.props.color), ['#72532F', '#72532F', '#F9F5EA', '#72532F']);
  assert.ok(tree.root.findAllByProps({ accessibilityLabel: '10 Sekunden zurück' }).length);
  // A detached DOM audio element no longer dispatches React handlers. Model
  // that here rather than asking an unmounted test tree for event props.
  player.pause = () => { player.paused = true; };
  await act(async () => tree.unmount()); tree = null;
  assert.equal(player.paused, true, 'leaving the card stops inline playback');

  const native = await readFile(path.join(root, 'modules/cryptlink-guard/ios/QyveilVoicePlayback.swift'), 'utf8');
  const colorSource = await readFile(path.join(root, 'constants/colors.ts'), 'utf8');
  const navyColors = colorSource.slice(colorSource.indexOf('const navy'), colorSource.indexOf('const sand'));
  const sandColors = colorSource.slice(colorSource.indexOf('const sand'));
  for (const [nativeToken, appToken] of Object.entries({
    background: 'background', card: 'card', text: 'foreground', muted: 'mutedForeground',
    icon: 'icon', primary: 'primary', receive: 'receive',
    primaryForeground: 'primaryForeground', receiveForeground: 'receiveForeground',
  })) {
    const match = native.match(new RegExp(`static var ${nativeToken}: UIColor \\{ color\\(0x([A-F0-9]{6}), 0x([A-F0-9]{6})\\)`));
    assert.ok(match, `native voice palette contains ${nativeToken}`);
    for (const [index, source] of [[1, navyColors], [2, sandColors]]) {
      const token = source.match(new RegExp(`\\b${appToken}: '#([A-F0-9]{6})'`));
      assert.equal(match[index], token?.[1], `voice ${nativeToken} matches app ${index === 1 ? 'Navy' : 'Sand'}`);
    }
  }
  assert.doesNotMatch(native, /green: 1, blue: 0\.271|0\.424, green: 0\.714/);
  assert.match(native, /button\.tintColor = VoicePlaybackInk\.icon/);
  assert.match(native, /playButton\.tintColor = incoming \? VoicePlaybackInk\.receiveForeground : VoicePlaybackInk\.primaryForeground/);
  for (const symbol of ['backward.end.fill', 'gobackward.10', 'goforward.10', 'pause.fill', 'play.fill']) {
    assert.ok(native.includes(symbol));
  }
  assert.match(native, /coverage\?\.discontinuity\(position: target/);
  assert.match(native, /func attachInline\(to container: UIView\)/);
  assert.match(native, /container.addSubview\(view\)/);
  assert.match(native, /if !player.isPlaying, onStart\?\(\) == false/);
  assert.match(native, /Self.activePlayback = self/);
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
