// Actual reader components and reading lifecycle; mocked platform/native view.
// Does not qualify UIKit gestures, scroll interaction or a signed iPhone build.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { messageCardPlatform } from './fixtures/message-card-platform.mjs';
import { checkReaderLifecycle } from './fixtures/message-reader-lifecycle.mjs';
const require = createRequire(import.meta.url);
const React = require('react');
const { act, create } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const h = { os:'ios', appState:'active', calls:0, shows:[], hides:0, privacyError:false,
  delay:false, resolve:null, mono:0, visible:[], reads:0, focused:true, listeners:new Set(),
  automatic:0, operations:[], removals:[], protection:{one_time:false,password_protected:false,tap_required:false} };
globalThis.__tapReaderTest = h;
const payload=JSON.stringify({kind:'text',id:'a'.repeat(32),text:'Private fixture plaintext',
  metadata:{created_at:123,reply_to:null}});
h.payload=payload;
const events=new Map(), intervals=new Map();
let sequence=0, tree;
const original={document:globalThis.document,window:globalThis.window,performance:globalThis.performance,
  setInterval:globalThis.setInterval,clearInterval:globalThis.clearInterval};
const originalNow=Date.now;
h.wall=originalNow();
Date.now=()=>h.wall;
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
    './wallet/ChatPaymentCard': `export const ChatPaymentCard='ChatPaymentCard';`,
    '@/lib/wallet/chat-wallet': `export async function processNativeChatAcceptance(){}`,
    'react-native':messageCardPlatform + `
      import React from 'react';
      export const Modal=p=>p.visible?React.createElement('Modal',p,p.children):null;
      export const Platform={get OS(){return globalThis.__tapReaderTest.os}},StyleSheet={create:x=>x};
      export const AppState={get currentState(){return globalThis.__tapReaderTest.appState},
        addEventListener:(_e,fn)=>{const s=globalThis.__tapReaderTest.listeners;s.add(fn);return{remove:()=>s.delete(fn)}}};`,
    'expo-router':`import React from 'react';export const useFocusEffect=fn=>{
      const h=globalThis.__tapReaderTest;React.useEffect(()=>h.focused?fn():undefined,[fn,h.focused]);};`,
    'expo':`export const requireNativeView=()=> 'PrivacyView';`,
    'expo-clipboard':`export const setStringAsync=async text=>{globalThis.__tapReaderTest.copied=text;};`,
    '@expo/vector-icons':`export const Feather='Feather';`,
    '@/hooks/useColors':`export const useColors=()=>({primary:'#5BFF45',receive:'#6CB6FF'});`,
    './ui':`export const Card='Card',AppText='AppText',Notice='Notice',Action='Action',layout={row:{},input:{}};`,
    '@/components/LocalizedTextInput':`export const TextInput='TextInput';`,
    '@/lib/guard':`import {watchRead} from '@/lib/reading';
      const h=globalThis.__tapReaderTest;
      // A foreground UIKit view can remain attached after router blur.
      // Model one-shot native grants, not an invented router-focus guard.
      const tokens=new Map();let serial=0;
      const prepare=async id=>{
        if(h.appState!=='active')throw Error('native scene inactive');
        const token=String(++serial);tokens.set(token,id);return token;
      };
      const show=async(token,text,seconds,body,copyLabel)=>{
        if(!tokens.delete(token)||h.appState!=='active')return false;
        h.nativeCopy=body||'';h.shows.push({token,text,seconds,body,copyLabel});return true;
      };
      export const parallelPrivacyAvailable=true;
      export const nativePrivacy={prepare,prepareParallel:prepare,
        mediaViewVersion:()=>1,imageReadingVersion:()=>1,imageFilenameVersion:()=>1,
        fileReadingVersion:()=>1,fileViewVersion:()=>1,voiceVersion:()=>1,
        measureContentHeight:async()=>24,
        copyText:async()=>{if(h.nativeCopy)h.copied=h.nativeCopy},
        armMedia:async(...args)=>{h.armed=args;return true},
        hideOne:async id=>{
          for(const [token,owner] of tokens)if(owner===id)tokens.delete(token);
          h.nativeCopy='';for(const fn of h.nativeViews)fn({nativeEvent:{visible:false}});
        },
        showParallel:show,show,showCopyable:show};
      export const requirePrivacy=async()=>{if(h.privacyError)throw Error('privacy unavailable')};
      watchRead(()=>{h.hides++;h.nativeCopy='';tokens.clear()});`,
    '@/lib/ratchet-lab':`const h=globalThis.__tapReaderTest;
      export const automaticReadingAvailable=true,mediaViewingAvailable=true;
      export const labInspect=async()=>{if(h.inspectFailure)throw Error('inspection unavailable');return {...h.protection}};
      export const labRequest=async op=>{h.operations.push(op);
        if(op.operation==='FileStatus')return{pending_file_version:1};
        if(op.operation==='CompleteMedia')return{consumed:true};
        throw Error('unexpected operation '+op.operation)};
      export const labReadAutomatic=async()=>{if(h.captureDenied)throw Error('SCREEN_CAPTURE_PROTECTION_REQUIRED');h.automatic++;if(h.delayAutomatic)
        return new Promise(resolve=>{h.resolve=()=>resolve(h.payload)});
        return h.protection.tap_required?JSON.stringify({tap_required:true}):h.payload};
      export const labRead=async(_id,_receipt,_en,_prod,pw)=>{
        if(h.captureDenied)throw Error('SCREEN_CAPTURE_PROTECTION_REQUIRED');
        h.calls++;if(h.protection.password_protected&&pw!=='fixture-password')return JSON.stringify({password_required:true});
        return h.delay?new Promise(resolve=>{h.resolve=()=>resolve(h.payload)}):h.payload;};`,
    '@/lib/image-attachments/store':`const h=globalThis.__tapReaderTest;
      export const imageForMessage=async()=>null,removeImages=async(...args)=>{h.removals.push(args)};`,
    '@/lib/image-attachments/message':`export const isImageMessage=()=>false;
      export const readImage=async()=>{throw Error('image outside tap-reader fixture')};`,
    '@/lib/file-attachments/message':`export const isFileMessage=text=>text==='fixture voice';
      export const readFileMessage=async()=>({base64:'AA==',name:'fixture.m4a',size:1,type:'audio/mp4'});`,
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
  const mount=async(Component,{english=true,incoming=false,automaticDelay=false,...extra}={})=>{
    if(tree)await act(async()=>tree.unmount());
    h.calls=0;h.automatic=0;h.shows=[];h.visible=[];h.reads=0;h.privacyError=false;h.captureDenied=false;h.delay=false;h.appState='active';h.mono=0;
    h.focused=true;h.nativeViews=[];h.operations=[];h.removals=[];h.armed=null;h.nativeCopy='';
    h.delayAutomatic=automaticDelay;
    h.protection={one_time:false,password_protected:false,tap_required:false,...extra.protection};
    delete extra.protection;
    document.hidden=false;
    h.element=React.createElement(Component,{
      connection:'contact',receipt:'encrypted-message-id',english,production:true,seconds:7,tone:'receive',
      actions:info=>React.createElement(React.Fragment,null,
        !incoming && React.createElement(MessageCardIcon,{icon:'share-2',label:'Share',testID:'fixture-share',onPress:()=>{}}),
        info,
        React.createElement(MessageCardIcon,{icon:'trash-2',label:'Delete',testID:'fixture-delete',danger:true,onPress:()=>h.actions=(h.actions||0)+1})),
      onRead:()=>h.reads++,onVisibilityChange:v=>h.visible.push(v),...extra});
    await act(async()=>{tree=create(h.element);});
    h.nativeViews=tree.root.findAllByType('PrivacyView').map(n=>n.props.onVisibility);
    if(extra.seconds!==0) assert.equal(h.calls,0,'rendering ciphertext must not decrypt');
    assert.equal(find('message-reader-card').props.accessible,false,'do not group native plaintext into the action');
    assert.equal(tree.root.findByType('Card').props.tone,'receive','incoming remains blue');
    const expanded=state().expanded;
    assert.deepEqual(tree.root.findByType('Card').props.style,
      {paddingTop:5,paddingBottom:expanded?14:5,paddingHorizontal:20,gap:expanded?4:12},
      'current collapsed/expanded card spacing');
    assert.equal(find('message-reader-toggle').findByType('AppText').props.children,
      `${expanded?(english?'Message':'Nachricht'):english ? 'Encrypted message' : 'Verschlüsselte Nachricht'} encr...e-id`,
      'message label shows the first and last four ID characters');
    assert.equal(tree.root.findAllByType('Action').length,0,'no separate Read/Hide button');
    assert.equal(find('fixture-delete'),undefined,'card icons are hidden with the plaintext');
  };
  const tap=async()=>{h.wall+=401;await act(async()=>{
    const card = find('message-reader-card');
    if (card.props.onPress) card.props.onPress();
    else find('message-reader-toggle').props.onPress({ stopPropagation() {} });
  });};
  const menu=async()=>act(async()=>find('message-reader-menu').props.onPress({stopPropagation(){}}));
  const closeMenu=async()=>{if(find('message-actions-close'))await act(async()=>find('message-actions-close').props.onPress());};
  for(const Component of [LabReader,BrowserLabReader]){
    await mount(Component,{incoming:true,localTime:'Received locally: 10:04'});
    await tap();
    await menu();
    assert.equal(find('fixture-share'),undefined,'incoming cards do not need an outgoing Share action to show Info');
    assert.ok(find('message-reader-info'),'received messages have the same Info control');
    await act(async()=>find('message-reader-info').props.onPress({stopPropagation(){}}));
    const details=find('message-reader-details').props.children;
    assert.match(details,/Received locally: 10:04/,'incoming Info contains the local receive time');
    assert.match(details,/ID:.*\nSender time:/,'incoming Info contains authenticated message metadata');
    assert.equal(state().expanded,true,'incoming Info must not close the message');
    if(Component===BrowserLabReader){
      h.copied='';
      await menu();
      await act(async()=>find('message-reader-copy').props.onPress({stopPropagation(){}}));
      assert.equal(h.copied,'Private fixture plaintext','received-message Copy excludes IDs and timestamps');
    }else{
      assert.equal(h.shows[0].body,'Private fixture plaintext','incoming native Copy receives only the body');
      assert.equal(h.shows[0].copyLabel,'Copy message text');
      await menu();
      await act(async()=>find('message-reader-copy').props.onPress({stopPropagation(){}}));
      assert.equal(h.copied,'Private fixture plaintext','native header action delegates copy of the body only');
    }
    await closeMenu();await tap();
    assert.equal(find('message-reader-info'),undefined,'incoming Info disappears when plaintext is hidden');
    assert.equal(find('message-reader-copy'),undefined,'incoming Copy disappears when plaintext is hidden');
  }
  for(const Component of [LabReader,BrowserLabReader]){
    await mount(Component);
    assert.equal(find('message-reader-toggle').props.accessibilityLabel,'Decrypt message');
    await tap();assert.equal(h.calls,1);assert.equal(state().expanded,true);
    assert.equal(h.visible.at(-1),true);
    assert.equal(find('message-reader-details'),undefined,'metadata is hidden when first decrypted');
    await menu();
    assert.deepEqual(find('message-actions-menu').findAllByType('Pressable').map(n=>n.props.testID),
      ['message-reader-copy','fixture-share','message-reader-info','fixture-delete','message-actions-close'],
      'Info is between Share and Delete in the explicit actions menu');
    let infoStopped=0;
    await act(async()=>find('message-reader-info').props.onPress({stopPropagation:()=>infoStopped++}));
    assert.equal(infoStopped,1);
    assert.ok(JSON.stringify(find('message-reader-details').props.children).includes('ID:'));
    assert.ok(JSON.stringify(find('message-reader-details').props.children).includes('Sender time:'));
    assert.equal(state().expanded,true,'Info does not hide or re-decrypt the message');
    assert.equal(h.calls,1);
    await menu();
    await act(async()=>find('message-reader-info').props.onPress({stopPropagation(){}}));
    assert.equal(find('message-reader-details'),undefined,'Info toggles metadata closed');
    await menu();
    assert.ok(find('message-actions-menu'));assert.ok(find('fixture-delete'),'action icon is inside the open message menu');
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
      await menu();
      await act(async()=>find('message-reader-copy').props.onPress({stopPropagation:()=>copyStopped++}));
      assert.equal(copyStopped,1);
      assert.equal(h.copied,'Private fixture plaintext','clipboard excludes sender time, receipt and message ID');
      assert.equal(h.calls,1,'copy never decrypts again');
      assert.equal(state().expanded,true,'copy does not toggle the card');
    }
    const before=h.hides;
    await closeMenu();await tap();assert.equal(state().expanded,false);assert.equal(h.calls,1,'second tap hides, never decrypts again');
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
  await menu();
  assert.equal(find('message-reader-copy').props.accessibilityLabel,'Nachrichtentext kopieren');
  await act(async()=>find('message-reader-copy').props.onPress({stopPropagation(){}}));
  assert.equal(h.copied,bodyOnly,'copy preserves exact body content and whitespace');
  h.copied=null;h.mono=16000;
  await menu();
  await act(async()=>find('message-reader-copy').props.onPress({stopPropagation(){}}));
  assert.equal(h.copied,null,'expired reader cannot copy even before its timer fires');
  assert.equal(state().expanded,false);
  h.payload=payload;
  const lifecycleFailures=await checkReaderLifecycle({
    React,act,LabReader,BrowserLabReader,h,payload,intervals,mount,tap,menu,find,state,
    root:()=>tree.root,snapshot:()=>JSON.stringify(tree.toJSON()),hideRead,
    rerender:async()=>act(async()=>tree.update(React.cloneElement(h.element))),
    emit:async type=>act(async()=>[...(events.get(type)||[])].forEach(fn=>fn())),
    unmount:async()=>{if(tree)await act(async()=>tree.unmount());tree=null;},
  });
  for (const [Component, os] of [[LabReader, 'ios'], [BrowserLabReader, 'web']]) {
    h.os = os;
    for (const english of [true, false]) {
      for (const protection of [
        { one_time: true, tap_required: true },
        { password_protected: true, tap_required: true },
        { one_time: true, password_protected: true, tap_required: true },
      ]) {
        for (const seconds of [0, 7]) {
          await mount(Component, { english, protection, seconds });
          h.captureDenied = true;
          await tap();
          assert.match(JSON.stringify(tree.toJSON()), english ? /Enable “Prevent screen captures”/ : /Aktiviere „Bildschirmaufnahmen verhindern“/);
          assert.equal(state().expanded, false, 'protected message stays closed');
          assert.equal(h.calls, 0, 'capture rejection precedes plaintext read or password prompt');
          assert.equal(h.shows.length, 0);
          assert.equal(h.reads, 0, 'rejection must not refresh as consumed');
        }
      }
    }
  }
  const nativeCopySource=await readFile(new URL('../modules/cryptlink-guard/ios/CryptLinkPrivacyView.swift',import.meta.url),'utf8');
  const browserSource=await readFile(new URL('../components/BrowserLabReader.tsx',import.meta.url),'utf8');
  assert.doesNotMatch(browserSource,/\{text\s*&&\s*<View/,'empty text must not become a direct View child');
  assert.match(nativeCopySource,/copyBody = nil/);
  assert.match(nativeCopySource,/guard deadline != nil, \(parallel \|\| PrivacySession\.owner === self\), PrivacySession\.safe,/);
  assert.match(nativeCopySource,/setItems\(\[\["public\.utf8-plain-text": body\]\]/);
  assert.match(nativeCopySource,/\.localOnly: true/);
  if(tree)await act(async()=>tree.unmount());tree=null;
  assert.equal(intervals.size,0);assert.equal([...events.values()].reduce((n,s)=>n+s.size,0),0);
  assert.equal(h.listeners.size,0,'all native AppState subscriptions are removed');
  console.log('PASS: actual browser/native readers use full-card tap reveal/hide, no Read button, DE/EN and independent plaintext accessibility; preserve colors, native-only plaintext, timeouts, privacy failure, background guards, single-flight reads and visibility/action cleanup. Mocked native platform, not an iPhone gesture test.');
  if(lifecycleFailures.length) throw new AggregateError(lifecycleFailures,'Reader lifecycle regressions (not fixture/bundling failures)');
}finally{
  if(tree)await act(async()=>tree.unmount());
  Object.assign(globalThis,original);
  Date.now=originalNow;
  delete globalThis.__tapReaderTest;
  await rm(temp,{recursive:true,force:true});
}
