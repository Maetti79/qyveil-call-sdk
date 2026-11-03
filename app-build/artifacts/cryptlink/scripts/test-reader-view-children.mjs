import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react'), { act, create } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const oldWindow = globalThis.window, oldDocument = globalThis.document;
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
const state = { text: 'A normal message', kind: 'text', invalid: [], hides: new Set(), downloads: [] };
globalThis.__readerChildren = state;
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-reader-children-'));
let tree;
try {
  const stubs = {
    'react-native': `export const Image='Image',View='View',Pressable='Pressable',Linking={},StyleSheet={create:x=>x},useColorScheme=()=> 'dark';`,
    '@expo/vector-icons': `export const Feather='Feather';`,
    './ImageMagnifier': `export const MagnifyButton='Magnify',BrowserImageZoom='ImageZoom';`,
    './MessageProtectionBadges': `export const MessageProtectionBadges='Protection';`,
    'expo-router': `import React from 'react';export const useFocusEffect=fn=>React.useEffect(fn,[fn]);`,
    '@/lib/reading': `const s=globalThis.__readerChildren;
      export const currentRead=()=>()=>true,beginRead=()=>()=>true,readDeadline=()=>({expired:()=>false}),
      watchRead=fn=>{s.hides.add(fn);return()=>s.hides.delete(fn)},hideRead=()=>{for(const fn of s.hides)fn()};`,
    '@/lib/ratchet-lab': `export const labInspect=async()=>({protection_version:1,one_time:false,password_protected:false,tap_required:false}),
      labRead=async()=>JSON.stringify({text:globalThis.__readerChildren.text}),labReadAutomatic=labRead;
      export const labRequest=async request=>{
        if(request.operation==='Inspect')return labInspect();
        throw new Error('Unexpected reader operation: '+request.operation);
      };`,
    '@/lib/ratchet-read-text': `export const ratchetReadDetails=()=>'';`,
    './ui': `export const AppText='Text',Notice='Notice';`,
    './TappableMessageCard': `import React from 'react';export function TappableMessageCard(props){
      React.Children.toArray(props.children).forEach(child=>{
        if(typeof child==='string'||typeof child==='number')globalThis.__readerChildren.invalid.push(child);
      });return React.createElement('Card',props,props.children);
    }`,
    './MessageOptionsModal': `export const usePasswordPrompt=()=>({ask:async()=>null,element:null});`,
    '@/lib/read-with-password': `export const readWithPassword=async fn=>JSON.parse(await fn());`,
    '@/hooks/useReaderVisibility': `export const useReaderVisibility=()=>{};`,
    'expo-clipboard': `export const setStringAsync=async()=>{};`,
    '@/lib/image-attachments/message': `export const isImageMessage=()=>globalThis.__readerChildren.kind==='image',readImage=async()=>({base64:'AQID',width:1,height:1,name:'fixture-image.jpg'});`,
    '@/lib/file-attachments/message': `export const isFileMessage=()=>['file','voice'].includes(globalThis.__readerChildren.kind),readFileMessage=async()=>({base64:'AQID',name:globalThis.__readerChildren.kind==='voice'?'2026-10-27_120000_16.m4a':'example.pdf',size:3,type:globalThis.__readerChildren.kind==='voice'?'audio/mp4':'application/pdf'});`,
    '@/lib/image-attachments/store': `export const removeImages=async()=>{};`,
    './FileExportAction': `export const FileExportAction='FileExport';`,
    './BrowserVoicePlayback': `export const BrowserVoicePlayback='VoicePlayback';`,
    './BrowserFilePreview': `export const BrowserFilePreview='FilePreview';`,
    './OpenLocation': `export const OpenLocation='Location';`,
    '@/lib/location-message': `export const locationMapUrl=()=>null;`,
  };
  const outfile = path.join(dir, 'reader.cjs');
  await build({ entryPoints: ['artifacts/cryptlink/components/BrowserLabReader.tsx'], bundle: true, platform: 'node', format: 'cjs', outfile,
    plugins: [{ name: 'fixtures', setup(b) {
      b.onResolve({ filter: /.*/ }, a => {
        if (a.path === 'react' || a.path.startsWith('react/')) return { path: require.resolve(a.path), external: true };
        if (a.path in stubs) return { path: a.path, namespace: 'fixture' };
      });
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ contents: stubs[a.path], loader: 'js' }));
    } }] });
  const { BrowserLabReader } = require(outfile);
  await act(async () => { tree = create(React.createElement(BrowserLabReader, {
    connection: 'fixture', receipt: 'fixture', english: true, onRead() {}, seconds: 15,
  })); });
  assert.deepEqual(state.invalid, [], 'closed card must not contain empty text nodes');
  assert.equal(tree.root.findByType('Card').props.exportAction, undefined);
  await act(async () => tree.root.findByType('Card').props.onToggle());
  assert.ok(tree.root.findAllByType('Text').some(x => x.props.children === state.text));
  assert.deepEqual(state.invalid, [], 'plaintext belongs inside Text');
  await act(async () => tree.root.findByType('Card').props.onToggle());
  assert.equal(tree.root.findByType('Card').props.visible, false);
  assert.deepEqual(state.invalid, [], 'reclosed card must not contain text nodes');
  globalThis.document.body = { appendChild() {} };
  globalThis.document.createElement = () => ({
    click() { state.downloads.push(this.download); }, remove() {},
  });
  for (const kind of ['image', 'file']) {
    state.kind = kind;
    assert.equal(tree.root.findAllByType('Image').length, 0, 'Closed cards do not reveal an image');
    assert.equal(tree.root.findAllByProps({ testID: 'file-summary' }).length, 0, 'Closed cards do not reveal a file type');
    await act(async () => tree.root.findByType('Card').props.onToggle());
    const action = tree.root.findByType('Card').props.exportAction;
    assert.equal(action.type, 'FileExport', `${kind} exposes save action to menu`);
    assert.equal(tree.root.findAllByType('FileExport').length, 0, 'save action is not in message body');
    if (kind === 'image') {
      await act(async () => tree.root.findByType('Magnify').props.onPress());
      assert.equal(tree.root.findAllByType('ImageZoom').length, 1, 'magnify opens image overlay');
      await act(async () => tree.root.findByType('ImageZoom').props.onClose());
      assert.equal(tree.root.findAllByType('ImageZoom').length, 0);
      await act(async () => tree.root.findByType('Magnify').props.onPress());
    } else assert.equal(tree.root.findAllByType('Magnify').length, 0, 'files have no magnifier');
    await action.props.onExport();
    assert.equal(state.downloads.at(-1), kind === 'file' ? 'example.pdf' : 'fixture-image.jpg');
    globalThis.document.hidden = true;
    await assert.rejects(action.props.onExport, /no longer visible/);
    globalThis.document.hidden = false;
    await act(async () => tree.root.findByType('Card').props.onToggle());
    assert.equal(tree.root.findAllByType('ImageZoom').length, 0, 'concealing revokes enlarged image');
    assert.equal(tree.root.findByType('Card').props.exportAction, undefined);
    await assert.rejects(action.props.onExport, /no longer visible/);
  }
  state.kind = 'voice';
  await act(async () => tree.root.findByType('Card').props.onToggle());
  assert.equal(tree.root.findAllByType('VoicePlayback').length, 1);
  const visibleLabels = tree.root.findAllByType('Text').map(node =>
    React.Children.toArray(node.props.children).filter(value => typeof value === 'string' || typeof value === 'number').join('')
  ).join('\n');
  assert.ok(!visibleLabels.includes('2026-10-27_120000_16.m4a'), 'Open voice presentation does not reveal a filename');
  assert.equal(tree.root.findByType('VoicePlayback').props.name, undefined, 'Player receives no display filename');
  await act(async () => tree.root.findByType('Card').props.onToggle());
  assert.equal(tree.root.findAllByType('VoicePlayback').length, 0, 'Concealed cards reveal neither voice player nor type');
  console.log('PASS: real BrowserLabReader closed/open/reclosed children contain no raw View text, including empty strings.');
  console.log('PASS: image/file Save as is menu-only, downloads with a filename, and rejects hidden/concealed exports.');
} finally {
  if (tree) await act(async () => tree.unmount());
  globalThis.window = oldWindow; globalThis.document = oldDocument;
  delete globalThis.__readerChildren;
  await rm(dir, { recursive: true, force: true });
}
