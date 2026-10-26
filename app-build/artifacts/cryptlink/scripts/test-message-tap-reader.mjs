// Actual reader components and reading lifecycle; mocked platform/native view.
// Does not qualify UIKit gestures, scroll interaction or a signed iPhone build.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react');
const { act, create } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const h = { os:'ios', appState:'active', calls:0, shows:[], hides:0, privacyError:false,
  delay:false, resolve:null, mono:0, visible:[], reads:0 };
globalThis.__tapReaderTest = h;
const payload=JSON.stringify({kind:'text',id:'a'.repeat(32),text:'Private fixture plaintext',
  metadata:{created_at:123,reply_to:null}});
h.payload=payload;
const events=new Map(), intervals=new Map();
let sequence=0, tree;
const original={document:globalThis.document,window:globalThis.window,performance:globalThis.performance,
  setInterval:globalThis.setInterval,clearInterval:globalThis.clearInterval};
const listen=(type,fn)=>{if(!events.has(type))events.set(type,new Set());events.get(type).add(fn);};
const unlisten=(type,fn)=>events.get(type)?.delete(fn);
globalThis.document={hidden:false,addEventListener:listen,removeEventListener:unlisten};
globalThis.window={addEventListener:listen,removeEventListener:unlisten};
globalThis.performance=new Proxy(original.performance,{get(target,key){
  if(key==='now')return()=>h.mono;
  const value=Reflect.get(target,key,target);
  return typeof value==='function'?value.bind(target):value;
}});
globalThis.setInterval=fn=>{const id=++sequence;intervals.set(id,fn);return id;};
globalThis.clearInterval=id=>intervals.delete(id);
const temp=await mkdtemp(path.join(tmpdir(),'qyveil-tap-read-'));
try {
  const stubs={
    'react-native':`export const Pressable='Pressable',ActivityIndicator='ActivityIndicator',View='View';
      export const Platform={get OS(){return globalThis.__tapReaderTest.os}};
      export const AppState={get currentState(){return globalThis.__tapReaderTest.appState}};`,
    'expo':`export const requireNativeView=()=> 'PrivacyView';`,
    'expo-clipboard':`export const setStringAsync=async text=>{globalThis.__tapReaderTest.copied=text;};`,
    '@expo/vector-icons':`export const Feather='Feather';`,
    '@/hooks/useColors':`export const useColors=()=>({primary:'#5BFF45',receive:'#6CB6FF'});`,
    './ui':`export const Card='Card',AppText='AppText',Notice='Notice';`,
    '@/lib/guard':`import {watchRead} from '@/lib/reading';
      const h=globalThis.__tapReaderTest;
      export const nativePrivacy={prepare:async()=> 'token',show:async(token,text,seconds)=>{
        h.shows.push({token,text,seconds});return true;},
        showCopyable:async(token,text,seconds,body,copyLabel)=>{
          h.shows.push({token,text,seconds,body,copyLabel});return true;}};
      export const requirePrivacy=async()=>{if(h.privacyError)throw Error('privacy unavailable')};
      watchRead(()=>{h.hides++});`,
    '@/lib/ratchet-lab':`export const labRead=async()=>{
      const h=globalThis.__tapReaderTest;h.calls++;
      return h.delay?new Promise(resolve=>{h.resolve=()=>resolve(h.payload)}):h.payload;};`,
  };
  stubs['@/components/ui']=stubs['./ui'];
  const output=path.join(temp,'readers.cjs');
  const root=new URL('../',import.meta.url).pathname;
  await build({stdin:{contents:`
      export {LabReader} from ${JSON.stringify(root+'components/LabReader.tsx')};
      export {BrowserLabReader} from ${JSON.stringify(root+'components/BrowserLabReader.tsx')};
      export {MessageCardIcon} from ${JSON.stringify(root+'components/TappableMessageCard.tsx')};
      export {hideRead} from ${JSON.stringify(root+'lib/reading.ts')};`,
    resolveDir:root,loader:'tsx'},outfile:output,bundle:true,platform:'node',format:'cjs',
    define:{__DEV__:'true'},logLevel:'silent',
    plugins:[{name:'platform-boundaries',setup(b){
      b.onResolve({filter:/^react$/},()=>({path:require.resolve('react'),external:true}));
      b.onResolve({filter:/.*/},args=>Object.hasOwn(stubs,args.path)?{path:args.path,namespace:'stub'}:undefined);
      b.onLoad({filter:/.*/,namespace:'stub'},args=>({contents:stubs[args.path],loader:'js',resolveDir:root}));
    }}]});
  const {LabReader,BrowserLabReader,MessageCardIcon,hideRead}=require(output);
  const find=id=>tree.root.findAll(n=>typeof n.type==='string'&&n.props.testID===id)[0];
  const state=()=>find('message-reader-toggle').props.accessibilityState;
  const mount=async(Component,{english=true,incoming=false,...extra}={})=>{
    if(tree)await act(async()=>tree.unmount());
    h.calls=0;h.shows=[];h.visible=[];h.reads=0;h.privacyError=false;h.delay=false;h.appState='active';h.mono=0;
    document.hidden=false;
    await act(async()=>{tree=create(React.createElement(Component,{
      connection:'contact',receipt:'encrypted-message-id',english,production:true,seconds:7,tone:'receive',
      actions:info=>React.createElement(React.Fragment,null,
        !incoming && React.createElement(MessageCardIcon,{icon:'share-2',label:'Share',testID:'fixture-share',onPress:()=>{}}),
        info,
        React.createElement(MessageCardIcon,{icon:'trash-2',label:'Delete',testID:'fixture-delete',danger:true,onPress:()=>h.actions=(h.actions||0)+1})),
      onRead:()=>h.reads++,onVisibilityChange:v=>h.visible.push(v),...extra}));});
    assert.equal(h.calls,0,'rendering ciphertext must not decrypt');
    assert.equal(find('message-reader-card').props.accessible,false,'do not group native plaintext into the action');
    assert.equal(tree.root.findByType('Card').props.tone,'receive','incoming remains blue');
    assert.deepEqual(tree.root.findByType('Card').props.style,{paddingVertical:5,paddingHorizontal:20},'double horizontal padding while keeping vertical padding unchanged');
    assert.equal(find('message-reader-toggle').findByType('AppText').props.children,
      `${english ? 'Encrypted message' : 'Verschlüsselte Nachricht'} encr...e-id`,
      'message label shows the first and last four ID characters');
    assert.equal(tree.root.findAllByType('Action').length,0,'no separate Read/Hide button');
    assert.equal(find('fixture-delete'),undefined,'card icons are hidden with the plaintext');
  };
  const tap=async()=>act(async()=>find('message-reader-card').props.onPress());
  for(const Component of [LabReader,BrowserLabReader]){
    await mount(Component,{incoming:true,localTime:'Received locally: 10:04'});
    await tap();
    assert.equal(find('fixture-share'),undefined,'incoming cards do not need an outgoing Share action to show Info');
    assert.ok(find('message-reader-info'),'received messages have the same Info control');
    await act(async()=>find('message-reader-info').props.onPress({stopPropagation(){}}));
    const details=find('message-reader-details').props.children;
    assert.match(details,/Received locally: 10:04/,'incoming Info contains the local receive time');
    assert.match(details,/ID:.*\nSender time:/,'incoming Info contains authenticated message metadata');
    assert.equal(state().expanded,true,'incoming Info must not close the message');
    if(Component===BrowserLabReader){
      h.copied='';
      await act(async()=>find('message-reader-copy').props.onPress({stopPropagation(){}}));
      assert.equal(h.copied,'Private fixture plaintext','received-message Copy excludes IDs and timestamps');
    }else{
      assert.equal(h.shows[0].body,'Private fixture plaintext','incoming native Copy receives only the body');
      assert.equal(h.shows[0].copyLabel,'Copy message text');
    }
    await tap();
    assert.equal(find('message-reader-info'),undefined,'incoming Info disappears when plaintext is hidden');
    assert.equal(find('message-reader-copy'),undefined,'incoming Copy disappears when plaintext is hidden');
  }
  for(const Component of [LabReader,BrowserLabReader]){
    await mount(Component);
    assert.equal(find('message-reader-toggle').props.accessibilityLabel,'Decrypt message');
    await tap();assert.equal(h.calls,1);assert.equal(state().expanded,true);
    assert.equal(h.visible.at(-1),true);
    assert.equal(find('message-reader-details'),undefined,'metadata is hidden when first decrypted');
    assert.deepEqual(find('message-reader-actions').findAllByType('Pressable').map(n=>n.props.testID),
      ['fixture-share','message-reader-info','fixture-delete'],'Info is between Share and Delete');
    let infoStopped=0;
    await act(async()=>find('message-reader-info').props.onPress({stopPropagation:()=>infoStopped++}));
    assert.equal(infoStopped,1);
    assert.ok(JSON.stringify(find('message-reader-details').props.children).includes('ID:'));
    assert.ok(JSON.stringify(find('message-reader-details').props.children).includes('Sender time:'));
    assert.equal(state().expanded,true,'Info does not hide or re-decrypt the message');
    assert.equal(h.calls,1);
    await act(async()=>find('message-reader-info').props.onPress({stopPropagation(){}}));
    assert.equal(find('message-reader-details'),undefined,'Info toggles metadata closed');
    assert.ok(find('message-reader-actions'));assert.ok(find('fixture-delete'),'action icon is inside the open card');
    let iconStopped=0;const actionsBefore=h.actions||0;
    await act(async()=>find('fixture-delete').props.onPress({stopPropagation:()=>iconStopped++}));
    assert.equal(iconStopped,1);assert.equal(h.actions,actionsBefore+1);
    assert.equal(state().expanded,true,'icon tap must not hide the message');
    assert.equal(h.calls,1,'icon tap must not re-decrypt');
    if(Component===LabReader){
      assert.equal(h.shows[0].seconds,7,'native time limit is unchanged');
      assert.ok(h.shows[0].text.includes('Private fixture plaintext'));
      assert.equal(h.shows[0].text,'Private fixture plaintext','native displayed body excludes metadata by default');
      assert.equal(h.shows[0].body,'Private fixture plaintext','native copy receives the body, not the decorated display text');
      assert.equal(h.shows[0].copyLabel,'Copy message text');
      assert.ok(!JSON.stringify(tree.toJSON()).includes('Private fixture plaintext'),'native plaintext stays out of JS-rendered content');
    }else {
      assert.ok(JSON.stringify(tree.toJSON()).includes('Private fixture plaintext'));
      let copyStopped=0;
      await act(async()=>find('message-reader-copy').props.onPress({stopPropagation:()=>copyStopped++}));
      assert.equal(copyStopped,1);
      assert.equal(h.copied,'Private fixture plaintext','clipboard excludes sender time, receipt and message ID');
      assert.equal(h.calls,1,'copy never decrypts again');
      assert.equal(state().expanded,true,'copy does not toggle the card');
    }
    const before=h.hides;
    await tap();assert.equal(state().expanded,false);assert.equal(h.calls,1,'second tap hides, never decrypts again');
    assert.ok(h.hides>before);assert.equal(h.visible.at(-1),false);assert.equal(h.reads,1);
    assert.equal(find('fixture-delete'),undefined,'icons disappear immediately on hide');
    assert.equal(find('message-reader-copy'),undefined,'copy disappears when plaintext is hidden');
    assert.equal(find('message-reader-info'),undefined,'Info disappears when plaintext is hidden');
    assert.ok(!JSON.stringify(tree.toJSON()).includes('Private fixture plaintext'));
    // The focusable receipt is the keyboard/assistive action; stop bubbling
    // before the full-card handler can trigger a second toggle.
    let stopped=0;
    await act(async()=>find('message-reader-toggle').props.onPress({stopPropagation:()=>stopped++}));
    assert.equal(stopped,1);assert.equal(state().expanded,true);assert.equal(h.calls,2);
    await act(async()=>hideRead());assert.equal(state().expanded,false);
    await mount(Component,{english:false});
    assert.equal(find('message-reader-toggle').props.accessibilityLabel,'Nachricht entschlüsseln');
    await tap();assert.equal(find('message-reader-toggle').props.accessibilityLabel,'Nachricht verbergen');
    await mount(Component);
    h.delay=true;
    await act(async()=>{
      const press=find('message-reader-card').props.onPress;press();press();
    });
    assert.equal(h.calls,1,'rapid taps cannot create concurrent reads');
    assert.equal(state().busy,true);assert.equal(find('message-reader-card').props.disabled,true);
    await act(async()=>{hideRead();h.resolve();});
    assert.equal(state().expanded,false,'invalidated in-flight read cannot reveal');
    assert.equal(h.shows.length,0);
  }
  await mount(LabReader);h.privacyError=true;
  await tap();assert.equal(h.calls,0);assert.equal(state().expanded,false);
  assert.equal(tree.root.findByType('Notice').props.error,true,'native protection failure stays explicit and closed');
  await mount(LabReader);h.delay=true;await tap();
  h.appState='background';await act(async()=>h.resolve());
  assert.equal(h.shows.length,0,'background native read cannot reveal');
  await mount(LabReader);await tap();
  await act(async()=>tree.root.findByType('PrivacyView').props.onVisibility({nativeEvent:{visible:false}}));
  assert.equal(state().expanded,false);assert.equal(h.visible.at(-1),false,'native expiry updates tap state');
  await mount(BrowserLabReader);await tap();
  h.mono=16000;await act(async()=>[...intervals.values()].forEach(fn=>fn()));
  assert.equal(state().expanded,false,'browser timeout still hides');
  assert.equal(intervals.size,0);
  await tap();document.hidden=true;
  await act(async()=>[...(events.get('visibilitychange')||[])].forEach(fn=>fn()));
  assert.equal(state().expanded,false,'browser background still hides');
  // Metadata-looking lines written by the user belong to the body and must
  // survive unchanged; never recover body text by splitting the display label.
  const bodyOnly='  Body text\nID: this is part of my message\nSender time: also body\n';
  h.payload=JSON.stringify({...JSON.parse(payload),text:bodyOnly});
  await mount(BrowserLabReader,{english:false});await tap();
  assert.equal(find('message-reader-copy').props.accessibilityLabel,'Nachrichtentext kopieren');
  await act(async()=>find('message-reader-copy').props.onPress({stopPropagation(){}}));
  assert.equal(h.copied,bodyOnly,'copy preserves exact body content and whitespace');
  h.copied=null;h.mono=16000;
  await act(async()=>find('message-reader-copy').props.onPress({stopPropagation(){}}));
  assert.equal(h.copied,null,'expired reader cannot copy even before its timer fires');
  assert.equal(state().expanded,false);
  h.payload=payload;
  const nativeCopySource=await readFile(new URL('../modules/cryptlink-guard/ios/CryptLinkPrivacyView.swift',import.meta.url),'utf8');
  const browserSource=await readFile(new URL('../components/BrowserLabReader.tsx',import.meta.url),'utf8');
  assert.doesNotMatch(browserSource,/\{text\s*&&\s*<View/,'empty text must not become a direct View child');
  assert.match(nativeCopySource,/copyBody = nil/);
  assert.match(nativeCopySource,/PrivacySession\.owner === self, PrivacySession\.safe/);
  assert.match(nativeCopySource,/setItems\(\[\["public\.utf8-plain-text": body\]\]/);
  assert.match(nativeCopySource,/\.localOnly: true/);
  await act(async()=>tree.unmount());tree=null;
  assert.equal(intervals.size,0);assert.equal([...events.values()].reduce((n,s)=>n+s.size,0),0);
  console.log('PASS: actual browser/native readers use full-card tap reveal/hide, no Read button, DE/EN and independent plaintext accessibility; preserve colors, native-only plaintext, timeouts, privacy failure, background guards, single-flight reads and visibility/action cleanup. Mocked native platform, not an iPhone gesture test.');
}finally{
  if(tree)await act(async()=>tree.unmount());
  Object.assign(globalThis,original);
  delete globalThis.__tapReaderTest;
  await rm(temp,{recursive:true,force:true});
}
