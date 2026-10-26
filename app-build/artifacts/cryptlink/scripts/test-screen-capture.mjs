import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require=createRequire(import.meta.url);
const React=require('react');
const {create,act}=require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const root=path.resolve(import.meta.dirname,'..');
const temp=await mkdtemp(path.join(tmpdir(),'qyveil-capture-'));
const h={os:'ios',language:'en',api:null,privateRenders:0};
globalThis.__captureTest=h;
let tree;
try {
  const mocks={
    'react-native':`export const Platform={get OS(){return h.os}},View='View',Image='Image',ActivityIndicator='Spinner';`,
    '@/components/ui':`export const AppText='Text',Notice='Notice';`,
    '@/hooks/useColors':`export const useColors=()=>({background:'#000',primary:'#6d6'});`,
    '@/providers/LanguageProvider':`export const useLanguage=()=>({language:h.language});`,
    'expo-screen-capture':`export const isAvailableAsync=(...a)=>h.api.isAvailableAsync(...a),preventScreenCaptureAsync=(...a)=>h.api.preventScreenCaptureAsync(...a),allowScreenCaptureAsync=(...a)=>h.api.allowScreenCaptureAsync(...a);`,
  };
  const output=path.join(temp,'capture.cjs');
  await build({
    stdin:{contents:`export * from './lib/capture-protection';export * from './hooks/useScreenCaptureProtection';export * from './components/ScreenCaptureGate';`,resolveDir:root},
    outfile:output,bundle:true,platform:'node',format:'cjs',
    plugins:[{name:'capture-contract',setup(b){
      b.onResolve({filter:/^react$/},()=>({path:require.resolve('react'),external:true}));
      b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:a.path.endsWith('.png')?{path:'icon',namespace:'image'}:undefined);
      b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:'const h=globalThis.__captureTest;'+mocks[a.path]}));
      b.onLoad({filter:/.*/,namespace:'image'},()=>({contents:'export default "app-icon";'}));
    }}],
  });
  const {acquireCaptureProtection:acquire,useScreenCaptureProtection:useProtection,ScreenCaptureGate:Gate}=require(output);
  const calls=[];
  let finish;
  const api={isAvailableAsync:async()=>true,
    preventScreenCaptureAsync:async key=>{calls.push(['prevent',key]);await new Promise(r=>finish=r);},
    allowScreenCaptureAsync:async key=>{calls.push(['allow',key]);}};
  const lease=acquire(async()=>api);
  await new Promise(r=>setImmediate(r));
  const release=lease.release();
  await new Promise(r=>setImmediate(r));
  assert.equal(calls.length,1,'unmount must not release ahead of native acquisition');
  finish();await release;await lease.release();
  assert.deepEqual(calls.map(c=>c[0]),['prevent','allow'],'release must be idempotent');
  assert.equal(calls[0][1],calls[1][1]);
  const unavailable=acquire(async()=>({...api,isAvailableAsync:async()=>false}));
  await assert.rejects(unavailable.ready);await unavailable.release();
  const missing=acquire(async()=>{throw Error('native module missing');});
  await assert.rejects(missing.ready);await missing.release();
  const failed=acquire(async()=>({...api,preventScreenCaptureAsync:async()=>{throw Error('native failure');}}));
  await assert.rejects(failed.ready);await failed.release();
  assert.equal(calls.length,2,'failed/unavailable modules must not pretend protection succeeded');
  function Private(){h.privateRenders++;return React.createElement('Private');}
  function Host(){return React.createElement(Gate,{state:useProtection()},React.createElement(Private));}
  h.api=api;calls.length=0;
  await act(async()=>{tree=create(React.createElement(Host));});
  assert.equal(h.privateRenders,0,'never mount private app while native prevention is pending');
  assert.equal(tree.root.findAllByType('Spinner').length,1);
  await act(async()=>finish());
  assert.equal(tree.root.findAllByType('Private').length,1);
  await act(async()=>tree.unmount());tree=null;
  await new Promise(r=>setImmediate(r));
  assert.deepEqual(calls.map(c=>c[0]),['prevent','allow']);
  const previousKey=calls[0][1];
  h.api={...api,preventScreenCaptureAsync:async key=>{calls.push(['failed',key]);throw Error('unavailable');}};
  h.privateRenders=0;
  await act(async()=>{tree=create(React.createElement(Host));});
  assert.equal(h.privateRenders,0);assert.equal(tree.root.findAllByType('Notice').length,1);
  assert.match(JSON.stringify(tree.toJSON()),/Screen protection is unavailable/);
  assert.notEqual(calls.at(-1)[1],previousKey,'effect instances need independent SDK keys');
  h.language='de';
  await act(async()=>tree.update(React.createElement(Host)));
  assert.match(JSON.stringify(tree.toJSON()),/Bildschirmschutz ist nicht verfügbar/);
  await act(async()=>tree.unmount());tree=null;
  h.os='web';h.privateRenders=0;
  const before=calls.length;
  await act(async()=>{tree=create(React.createElement(Host));});
  assert.equal(tree.root.findAllByType('Private').length,1);assert.equal(calls.length,before,'developer browser must not call a native capture module');
  await act(async()=>tree.unmount());tree=null;
  const layout=await readFile(path.join(root,'app/_layout.tsx'),'utf8');
  assert.match(layout,/const captureProtection = useScreenCaptureProtection\(\)/);
  assert.equal((layout.match(/<ScreenCaptureGate state=\{captureProtection\}>/g)||[]).length,2,'normal app and isolated QR route both use the native gate');
  console.log('PASS: Expo native prevention readiness, failed/missing modules fail closed, pending/unmount ordering, idempotent release, unique SDK keys, localized blocked UI and browser isolation. Not a screenshot/device test.');
} finally {
  if(tree)await act(async()=>tree.unmount());
  delete globalThis.__captureTest;
  await rm(temp,{recursive:true,force:true});
}
