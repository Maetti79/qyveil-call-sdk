// Render the real readers + metadata hook; replace only platform APIs/crypto boundary.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react'), { act, create } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.__DEV__ = true;
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
const s = globalThis.__protectionReader = { pending: [], reads: [], hides: new Set(), once: false, password: false, cancel: true };
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-protection-ui-'));
const stubs = {
  'react-native': `export const Platform={OS:'ios'},AppState={currentState:'active'},View='View',Image='Image',Pressable='Pressable',Linking={};`,
  'expo-router': `import React from 'react';export const useFocusEffect=fn=>React.useEffect(fn,[fn]);`,
  'expo': `export const requireNativeView=()=> 'SecureView';`,
  '@/lib/guard': `const p=async()=>true;export const parallelPrivacyAvailable=true,nativePrivacy={
    fileReadingVersion:()=>1,voiceVersion:()=>1,playVoice:p,mediaViewVersion:()=>1,armMedia:p,
    imageReadingVersion:()=>1,imageFilenameVersion:()=>1,
    prepare:p,prepareParallel:p,show:async(_token,text)=>{globalThis.__protectionReader.nativeImage=text;return true},
    showCopyable:p,showParallel:p,hideOne:p,measureContentHeight:async()=>24
  },requirePrivacy=p;`,
  '@/lib/reading': `const s=globalThis.__protectionReader;
    export const currentRead=()=>()=>true,beginRead=()=>()=>true,readDeadline=()=>({expired:()=>!!s.expired}),
    watchRead=fn=>{s.hides.add(fn);return()=>s.hides.delete(fn)},hideRead=()=>{for(const fn of s.hides)fn()};`,
  '@/lib/ratchet-lab': `const s=globalThis.__protectionReader;
    export const labInspect=(id,receipt)=>new Promise((resolve,reject)=>s.pending.push({id,receipt,resolve,reject})),
    automaticReadingAvailable=true,mediaViewingAvailable=true;
    export const labRequest=async()=>{s.completes++;return {consumed:true}};
    export const labRead=async(id,receipt,english,production,pw)=>{
      s.reads.push({id,receipt,pw});if(s.password&&!pw)return JSON.stringify({password_required:true});
      return JSON.stringify({id:'msg',text:s.voice?'voice fixture':'opened text',one_time:s.once,media_pending:(s.voice||s.image)&&s.once});
    },labReadAutomatic=labRead;`,
  './ui': `export const AppText='Text',Notice='Notice',Action='Action';`,
  './TappableMessageCard': `import React from 'react';export const TappableMessageCard=p=>React.createElement('Card',p,p.children);`,
  './MessageOptionsModal': `export const usePasswordPrompt=()=>({element:null,ask:async()=>globalThis.__protectionReader.cancel?null:'private words 123'});`,
  './MessageProtectionBadges': `export const MessageProtectionBadges='Badges';`,
  './ImageMagnifier': `export const MagnifyButton='Magnify',BrowserImageZoom='Zoom';`,
  './FileExportAction': `export const FileExportAction='Export';`,
  './BrowserVoicePlayback': `export const BrowserVoicePlayback='BrowserVoicePlayback';`,
  './OpenLocation': `export const OpenLocation='Location';`,
  '@/hooks/useReaderVisibility': `export const useReaderVisibility=()=>{};`,
  '@/lib/ratchet-read-text': `export const ratchetReadDetails=()=>'';`,
  '@/lib/location-message': `export const locationMapUrl=()=>null;`,
  '@/lib/image-attachments/message': `export const isImageMessage=()=>!!globalThis.__protectionReader.image,
    readImage=async()=>({base64:'AA==',width:10,height:10,name:'2026-10-25_173045.jpg'});`,
  '@/lib/file-attachments/message': `export const isFileMessage=()=>!!globalThis.__protectionReader.voice,
    readFileMessage=async()=>({base64:'AA==',name:'Qyveil-voice.m4a',size:1,type:'audio/mp4'});`,
  '@/lib/image-attachments/store': `export const imageForMessage=async()=>null,
    removeImages=async(...args)=>{globalThis.__protectionReader.removals.push(args)};`,
  'expo-clipboard': `export const setStringAsync=async()=>{};`,
};
let tree;
try {
  for (const name of ['BrowserLabReader', 'LabReader']) {
    const outfile = path.join(dir, `${name}.cjs`);
    await build({ entryPoints: [new URL(`../components/${name}.tsx`, import.meta.url).pathname], bundle: true, platform: 'node', format: 'cjs', outfile,
      plugins: [{ name: 'platform', setup(b) {
        b.onResolve({ filter: /.*/ }, a => {
          if (a.path === 'react' || a.path.startsWith('react/')) return { path: require.resolve(a.path), external: true };
          if (a.path in stubs) return { path: a.path, namespace: 'fixture' };
        });
        b.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ contents: stubs[a.path], loader: 'js' }));
      } }] });
    const Component = require(outfile)[name];
    const card = () => tree.root.findByType('Card');
    const badges = () => tree.root.findByType('Badges').props;
    const props = { connection: 'contact', receipt: 'first', english: true, production: true, seconds: 15, onRead() {} };
    async function mount(extra = {}) {
      s.pending = []; s.reads = []; s.removals = []; s.completes = 0; s.nativeImage = undefined;
      await act(async () => { tree = create(React.createElement(Component, { ...props, ...extra })); });
      assert.equal(s.pending.length, 1);
      assert.equal(card().props.busy, true);
      assert.equal(badges().oneTime, false);
      assert.equal(badges().password, false);
      await act(async () => card().props.onToggle());
      assert.equal(s.reads.length, 0, 'no opening before authentication');
    }
    async function confirm() {
      await act(async () => s.pending.at(-1).resolve({
        protection_version: 1, one_time: s.once, password_protected: s.password, tap_required: s.once || s.password,
      }));
    }
    for (const voice of [false, true]) for (const once of [false, true]) for (const password of [false, true]) {
      s.voice = voice; s.once = once; s.password = password; s.cancel = true;
      await mount(); await confirm();
      assert.equal(card().props.visible, false);
      assert.equal(s.reads.length, 0, 'inspection never invokes Read');
      assert.equal(badges().oneTime, once, `${name}: once before first tap`);
      assert.equal(badges().password, password, `${name}: password before first tap`);
      await act(async () => card().props.onToggle());
      if (password) {
        assert.equal(card().props.visible, false, 'cancel leaves message closed');
        assert.equal(badges().oneTime, once, 'cancel preserves confirmed badges');
        assert.equal(badges().password, true);
        s.cancel = false;
        await act(async () => card().props.onToggle());
      }
      assert.equal(card().props.visible, true);
      if (voice) {
        assert.equal(card().props.onCopy, undefined, 'voice manifests must never be copied as plaintext');
        if (once) assert.equal(card().props.exportAction, undefined, 'one-time audio has no export');
        if (name === 'LabReader') assert.ok(tree.root.findAll(n => n.props.testID === 'voice-playback-open').length);
        else assert.equal(tree.root.findByType('BrowserVoicePlayback').props.data, 'AA==');
        if (once) {
          assert.equal(s.removals.length, 0, 'early close must retain encrypted audio sidecar');
          await act(async () => name === 'LabReader'
            ? tree.root.findByType('SecureView').props.onMediaConsumed({ nativeEvent: { connection: 'contact', receipt: 'first' } })
            : tree.root.findByType('BrowserVoicePlayback').props.onQualified());
          assert.equal(s.removals.length, 1, 'cleanup only follows acknowledged media exposure');
          assert.equal(s.completes, name === 'BrowserLabReader' ? 1 : 0);
        }
      }
      await act(async () => tree.unmount()); tree = null;
      // Automatic mode must wait for authentication and must not open protected messages.
      await mount({ seconds: 0 });
      if (name === 'LabReader') await act(async () => tree.root.findByType('SecureView').props.onLayout());
      await confirm();
      assert.equal(s.reads.length, once || password ? 0 : 1);
      assert.equal(badges().oneTime, once);
      assert.equal(badges().password, password);
      await act(async () => tree.unmount()); tree = null;
    }
    s.voice = false;
    for (const once of [false, true]) {
      s.image = true; s.once = once; s.password = false; s.expired = false;
      await mount(); await confirm();
      await act(async () => card().props.onToggle());
      if (name === 'BrowserLabReader') {
        assert.equal(card().props.visible, true);
        let stopped = false;
        await act(async () => tree.root.findByProps({testID:'message-image-open'}).props.onPress({
          stopPropagation() { stopped = true; },
        }));
        assert.equal(stopped, true, 'image tap does not toggle or hide the parent card');
        assert.equal(tree.root.findAllByType('Zoom').length, 1, 'tapping the image opens zoom');
        assert.equal(s.completes, 0, 'opening the zoom alone never consumes a one-time image');
        await act(async () => tree.root.findByType('Zoom').props.onClose());
        assert.equal(card().props.visible, true, 'closing zoom leaves the message visible');
        await act(async () => tree.root.findByType('Magnify').props.onPress());
        assert.equal(tree.root.findAllByType('Zoom').length, 1, 'magnifier remains available');
        await act(async () => tree.root.findByType('Zoom').props.onClose());
        s.expired = true;
        await act(async () => tree.root.findByProps({testID:'message-image-open'}).props.onPress({stopPropagation(){}}));
        assert.equal(tree.root.findAllByType('Zoom').length, 0, 'an expired image cannot reopen zoom');
      } else {
        assert.deepEqual(JSON.parse(s.nativeImage.slice('QVIMAGE:'.length)),
          {base64:'AA==',name:'2026-10-25_173045.jpg'}, 'native display receives the default image filename');
      }
      await act(async () => tree.unmount()); tree = null;
      s.image = false; s.expired = false;
    }
    // Receipt replacement: an old asynchronous result must never label a new message.
    await mount();
    await act(async () => tree.update(React.createElement(Component, { ...props, receipt: 'second' })));
    await act(async () => s.pending[0].resolve({ protection_version: 1, one_time: true, password_protected: true, tap_required: true }));
    assert.equal(badges().oneTime, false); assert.equal(badges().password, false);
    await act(async () => s.pending[1].reject(new Error('old build or invalid packet')));
    assert.equal(tree.root.findAllByType('Notice').length, 1);
    await act(async () => card().props.onToggle());
    assert.equal(s.reads.length, 0, 'failure must not fall back to consuming Read');
    await act(async () => tree.unmount()); tree = null;
    // Pending completion after unmount/cancel cannot update another reader.
    await mount();
    await act(async () => tree.unmount()); tree = null;
    await act(async () => s.pending[0].resolve({ protection_version: 1, one_time: true, password_protected: true, tap_required: true }));
  }
  console.log('PASS: text/voice/image readers; protected image tap/magnifier, expiry, parent-tap isolation, native image filenames, one-time gates, password cancellation and stale-result rejection.');
} finally {
  if (tree) await act(async () => tree.unmount());
  await rm(dir, { recursive: true, force: true });
}
