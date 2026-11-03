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
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-media-ui-'));
const workspace = fileURLToPath(new URL('../../../', import.meta.url));
const originalInterval = globalThis.setInterval, originalClear = globalThis.clearInterval;
let tree, next = 0;
const timers = new Map();
const c = { primary: '#5BFF45', receive: '#6CB6FF', card: '#0A0E0B', border: '#1E2A1F',
  foreground: '#FFFFFF', mutedForeground: '#999999', secondary: '#131A14' };
globalThis.__mediaColors = c;
try {
  const fixtures = {
    'react-native': `export const View='View',Image='Image',Pressable='Pressable',Modal='Modal',
      Platform={OS:'ios'},AppState={addEventListener:()=>({remove(){}})},StyleSheet={create:x=>x,absoluteFill:{}};`,
    '@expo/vector-icons': `export const Feather='Feather';`,
    '@/components/ui': `export const AppText='Text';`,
    '@/components/ThemedLogo': `export const ThemedLogo='ThemedLogo';`,
    './ui': `export const AppText='Text';`,
    '@/hooks/useColors': `export const useColors=()=>globalThis.__mediaColors;`,
    'expo': `export const requireNativeView=()=> 'NativeVideo';`,
    'expo-keep-awake': `export const useKeepAwake=()=>{};`,
    'react-native-safe-area-context': `export const useSafeAreaInsets=()=>({top:0,bottom:0});`,
    '@/providers/LanguageProvider': `export const useLanguage=()=>({language:'en'});`,
    '@/providers/AppLockProvider': `export const useAppLock=()=>({unlocked:true});`,
    '@/lib/live-calls/controller': `export const liveCalls={
      getSnapshot:()=>globalThis.__mediaCall,subscribe:()=>()=>{},initialize:async()=>{},
      suspend(){},available:()=>true,refreshAudioDiagnostics:async()=>{}};`,
    '@/lib/live-calls/preferences': `const prefs={audio:true,video:true};
      export const callPreferences={current:()=>prefs,subscribe:()=>()=>{}};`,
  };
  const outfile = path.join(dir, 'media.cjs');
  await build({ stdin: { contents: `
      export {AudioLevelMeter} from './artifacts/cryptlink/components/AudioLevelMeter';
      export {FileSummary,fileKind,formatBytes} from './artifacts/cryptlink/components/FileSummary';
      export {LiveCallHost} from './artifacts/cryptlink/components/LiveCallHost';`,
    resolveDir: workspace, loader: 'ts' },
    outfile, bundle: true, platform: 'node', format: 'cjs',
    plugins: [{ name: 'ui-boundaries', setup(b) {
      b.onResolve({ filter: /.*/ }, a => {
        if (a.path === 'react' || a.path.startsWith('react/')) return { path: require.resolve(a.path), external: true };
        if (a.path in fixtures) return { path: a.path, namespace: 'fixture' };
      });
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ contents: fixtures[a.path], loader: 'js' }));
    } }],
  });
  const { AudioLevelMeter, FileSummary, fileKind, formatBytes, LiveCallHost } = require(outfile);
  globalThis.setInterval = fn => { timers.set(++next, fn); return next; };
  globalThis.clearInterval = id => timers.delete(id);
  const props = { label: 'Microphone', level: .64, tone: 'local', unavailableText: 'Unavailable',
    mutedText: 'Muted', testID: 'meter' };
  const update = async extra => { await act(async () => {
    const element = React.createElement(AudioLevelMeter, { ...props, ...extra });
    if (tree) tree.update(element); else tree = create(element);
  }); };
  const tick = async n => { for (let i = 0; i < n; i++) await act(async () => { for (const fn of timers.values()) fn(); }); };
  const wave = () => tree.root.findByProps({ testID: 'meter-history' });
  const style = node => Object.assign({}, ...[node.props.style].flat());
  const bars = () => wave().children.filter(x => typeof x === 'object');
  await update({});
  assert.equal(bars().length, 40);
  assert.equal(style(bars().at(-1)).height, 51, 'Bars use actual perceptually scaled level');
  assert.equal(style(bars().at(-1)).backgroundColor, c.primary);
  await tick(100);
  assert.equal(bars().length, 40, 'History stays bounded');
  await update({ level: 0 });
  await tick(40);
  assert.ok(bars().every(b => style(b).height === 3), 'Silence pushes old speech out at the same level');
  await update({ muted: true });
  assert.equal(timers.size, 0);
  assert.equal(bars().length, 1, 'Mute clears history instead of displaying past speech');
  await update({ level: undefined });
  assert.equal(timers.size, 0);
  assert.equal(bars().length, 1);
  await update({ tone: 'remote' });
  assert.equal(style(bars().at(-1)).backgroundColor, c.receive);
  await act(async () => { tree.unmount(); tree = null; });
  assert.equal(timers.size, 0, 'Call unmount clears the sampling timer');

  assert.equal(fileKind('report.PDF').icon, 'file-text');
  assert.equal(fileKind('archive.zip').icon, 'archive');
  assert.equal(fileKind('sheet.csv').icon, 'grid');
  assert.equal(fileKind('opaque').icon, 'file');
  assert.equal(formatBytes(1536, false), '1,5 KiB');
  for (const [tone, accent] of [[undefined, c.primary], ['receive', c.receive]]) {
    await act(async () => { tree = create(React.createElement(FileSummary, {
      name: 'report.pdf', size: 1536, english: true, tone,
    })); });
    assert.ok(tree.root.findByProps({ testID: 'file-summary' }).props.accessibilityLabel.includes('report.pdf'));
    assert.equal(tree.root.findByType('Feather').props.color, accent);
    await act(async () => { tree.unmount(); tree = null; });
  }
  globalThis.__mediaCall = { phase: 'active', mode: 'audio', muted: false, camera: false,
    speaker: true, name: 'Contact', startedAt: Date.now() - 65000 };
  await act(async () => { tree = create(React.createElement(LiveCallHost)); });
  const count = id => tree.root.findAllByProps({ testID: id }).length;
  const header = tree.root.findByProps({ testID: 'call-header' });
  const contact = tree.root.findByProps({ testID: 'call-header-contact' });
  const timer = tree.root.findByProps({ testID: 'call-header-timer' });
  assert.ok(header.findAllByProps({ testID: 'call-header-contact' }).length, 'Contact is in the header');
  assert.equal(contact.props.children, 'Contact');
  assert.equal(contact.props.numberOfLines, 1, 'Long contact names truncate without displacing the timer');
  assert.equal(timer.props.children, '01:05');
  assert.equal(style(timer).textAlign, 'right');
  assert.equal(style(header).flexDirection, 'row');
  assert.equal(header.findByType('ThemedLogo').props.size, 24, 'Header uses the selected theme logo at the existing size');
  assert.equal(count('call-header-timer'), 1, 'Only one call timer is rendered');
  assert.ok(count('call-levels'), 'Audio-only calls retain their level panels');
  await act(async () => tree.root.findByProps({ testID: 'call-audio-diagnostics-toggle' }).props.onPress());
  assert.ok(count('call-audio-diagnostics'), 'Audio-only diagnostics can still be opened');
  for (const camera of [true, false]) {
    globalThis.__mediaCall = { ...globalThis.__mediaCall, mode: 'video', camera };
    await act(async () => tree.update(React.createElement(LiveCallHost)));
    assert.equal(count('call-levels'), 0, 'Video calls hide levels even when the local camera is off');
    assert.equal(count('call-audio-diagnostics-toggle'), 0, 'Video calls hide the diagnostics toggle');
    assert.equal(count('call-audio-diagnostics'), 0, 'Previously expanded diagnostics stay hidden over video');
    assert.ok(tree.root.findAllByType('NativeVideo').some(n => n.props.remote), 'Remote video remains rendered');
    assert.equal(count('call-local-preview'), camera ? 1 : 0, 'Self-preview follows the real camera state');
    if (camera) {
      const preview = tree.root.findByProps({ testID: 'call-local-preview' });
      assert.equal(style(preview).overflow, 'hidden');
      assert.ok(style(preview).borderRadius > 0);
      assert.equal(style(preview).top, 8, 'Preview is positioned below the header, relative to the call body');
      assert.equal(preview.findByType('NativeVideo').props.remote, false);
    }
    for (const id of ['call-mute', 'call-speaker', 'call-camera', 'call-switch', 'call-end'])
      assert.ok(count(id), `${id} remains available during video`);
  }
  await act(async () => { tree.unmount(); tree = null; });
  console.log('PASS: actual call screen hides levels/debug for video with either local camera state, retains video/controls, and preserves audio-only diagnostics. Mock native views, not an iPhone test.');
  const native = await readFile(path.join(workspace, 'artifacts/cryptlink/modules/cryptlink-guard/ios/CryptLinkPrivacyView.swift'), 'utf8');
  const host = await readFile(path.join(workspace, 'artifacts/cryptlink/components/LiveCallHost.tsx'), 'utf8');
  assert.doesNotMatch(host, /EXPERIMENTAL|EXPERIMENTELL|Both apps must stay in the foreground|Beide Apps müssen im Vordergrund bleiben/,
    'Call UI removes both experimental badges and the entire foreground notice');
  const voiceBranch = native.slice(native.indexOf('if voice, let duration'), native.indexOf('attachmentIcon.image = UIImage(systemName: voice'));
  assert.ok(voiceBranch.includes('QyveilVoicePlayback(bytes: bytes'));
  assert.ok(voiceBranch.includes('incoming: incoming, inline: true'));
  assert.ok(voiceBranch.includes('content.text = ""'), 'Inline voice has no filename label');
  assert.ok(!voiceBranch.slice(0, voiceBranch.indexOf('} else {')).includes('\\(name)'), 'Native voice label does not expose filename');
  assert.match(native, /func conceal\(\)[\s\S]*attachmentIcon\.image = nil; attachmentIcon\.isHidden = true/);
  assert.match(native, /picture\.contentMode = \.scaleAspectFit/);
  const callNative = await readFile(path.join(workspace, 'artifacts/cryptlink/modules/qyveil-call-candidate/ios/native/QyveilLiveCallNative.mm'), 'utf8');
  const videoFactory = callNative.slice(callNative.indexOf('UIView *QyveilLiveCallVideoView(BOOL remote)'));
  assert.match(videoFactory, /if \(!remote\) \{[\s\S]*?videoContentMode=UIViewContentModeScaleAspectFill;[\s\S]*?clipsToBounds=YES;/,
    'Only the self-preview is aspect-filled and clipped, not stretched');
  assert.match(callNative, /self\.renderer\.videoContentMode=UIViewContentModeScaleAspectFit;/,
    'Remote rendering retains aspect-fit by default');
  console.log('PASS: real level history, silence/mute/unavailable cleanup, bounded samples, directional file icons, sizes, and native filename/concealment source checks. Not native UIKit evidence.');
} finally {
  if (tree) await act(async () => tree.unmount());
  globalThis.setInterval = originalInterval; globalThis.clearInterval = originalClear;
  delete globalThis.__mediaColors;
  delete globalThis.__mediaCall;
  await rm(dir, { recursive: true, force: true });
}
