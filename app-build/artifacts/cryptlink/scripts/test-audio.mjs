import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import make from '../public/audio-codec/codec.mjs';
const compiled=await build({stdin:{contents:`export * from './lib/audio/framing';export * from './lib/audio/profiles';`,resolveDir:new URL('../',import.meta.url).pathname},bundle:true,platform:'node',format:'cjs',write:false});
const mod={exports:{}};new Function('module','exports','require',compiled.outputFiles[0].text)(mod,mod.exports,createRequire(import.meta.url));
const {audioFrames,AudioCollector,audioProfiles,checkAudioGeometry,audioLoopSeconds}=mod.exports,m=await make(),cap=m._qaudio_capacity(),samples=m._qaudio_samples();
const link='cryptlink://message?packet='+encodeURIComponent(JSON.stringify({domain:'qyveil-messages-mls3',version:3,suite:82,connection:'a'.repeat(32),body:'X'.repeat(1400)}));
const frames=audioFrames(link,'message',cap),collector=new AudioCollector('message',cap);
assert.equal(collector.accept(frames[0]),null);assert.equal(collector.accept(frames[0]),null);assert.equal(collector.received,1);
assert.equal(collector.duplicates,1);
let restored;
for(const frame of frames.slice(1).reverse())restored=collector.accept(frame)||restored;
assert.equal(restored,link);
assert.deepEqual(collector.completed,{received:frames.length,count:frames.length,duplicates:1});
assert.equal(new AudioCollector('pairing',cap).accept(frames[0]),null);
assert.throws(()=>audioFrames(link,'pairing',cap));
const damaged=Buffer.from(frames[0],'base64');damaged[50]^=1;
const broken=new AudioCollector('message',cap);assert.equal(broken.accept(damaged.toString('base64')),null);
for(const f of frames.slice(1))assert.equal(broken.accept(f),null);
const input=m._malloc(cap),wave=m._malloc(samples*4),output=m._malloc(cap),capture=m._malloc((samples+14000)*4);
try{
  m.HEAPU8.set(Buffer.from(frames[0],'base64'),input);
  assert.equal(m._qaudio_encode(input,cap,wave,samples),samples);
  const pcm=m.HEAPF32.slice(wave/4,wave/4+samples);
  assert.ok(pcm.every(Number.isFinite));
  assert.ok(Math.max(...pcm.subarray(0,5000).map(Math.abs))<=0.151);
  const shifted=new Float32Array(samples+14000);shifted.set(pcm.map(x=>x*0.7),4000);
  m.HEAPF32.set(shifted,capture/4);
  assert.equal(m._qaudio_decode(capture,shifted.length,output,cap),cap,'real C/WASM modem decodes offset/gain PCM');
  assert.deepEqual(Buffer.from(m.HEAPU8.slice(output,output+cap)),Buffer.from(frames[0],'base64'));
  m.HEAPF32.fill(0,capture/4,capture/4+shifted.length);
  assert.equal(m._qaudio_decode(capture,shifted.length,output,cap),-1,'silence rejected');
}finally{[input,wave,output,capture].forEach(p=>m._free(p));}
console.log(`PASS: actual Cyrinx BulkPHY WASM PCM loopback, framing/reordering/duplicates/hash/channel separation, silence rejection. ${cap} bytes/frame. Not an acoustic iPhone test.`);

for(const p of audioProfiles){
  const info=checkAudioGeometry(p.id,{capacity:m._qaudio_profile_capacity(p.id),samples:m._qaudio_profile_samples(p.id),
    low:m._qaudio_profile_low(p.id),high:m._qaudio_profile_high(p.id)});
  const pieces=audioFrames(link,'message',info.capacity), collect=new AudioCollector('message',info.capacity);
  const input=m._malloc(info.capacity),wave=m._malloc(info.samples*4),output=m._malloc(info.capacity);
  const shifted=m._malloc((info.samples+14000)*4);
  try{
    m.HEAPU8.set(Buffer.from(pieces[0],'base64'),input);
    assert.equal(m._qaudio_profile_encode(p.id,input,info.capacity,wave,info.samples),info.samples);
    const pcm=m.HEAPF32.slice(wave/4,wave/4+info.samples);
    const capture=new Float32Array(info.samples+14000);capture.set(pcm.map(x=>x*0.7),4000);
    m.HEAPF32.set(capture,shifted/4);
    assert.equal(m._qaudio_profile_decode(p.id,shifted,capture.length,output,info.capacity),info.capacity,`profile ${p.id} actual offset/gain decoding`);
    const decoded=Buffer.from(m.HEAPU8.slice(output,output+info.capacity)).toString('base64');
    assert.equal(decoded,pieces[0]);collect.accept(decoded);collect.accept(decoded);
    let result;
    for(const piece of pieces.slice(1).reverse())result=collect.accept(piece)||result;
    assert.equal(result,link,'all profiles preserve the exact same encrypted envelope');
    assert.equal(collect.completed.duplicates,1);
    for(const other of audioProfiles.filter(q=>q.id!==p.id)){
      const otherCapacity=m._qaudio_profile_capacity(other.id),out=m._malloc(otherCapacity);
      try{assert.equal(m._qaudio_profile_decode(other.id,shifted,capture.length,out,otherCapacity),-1,'wrong profile must not decode');}
      finally{m._free(out);}
    }
    assert.equal(audioLoopSeconds(pieces.length,info),pieces.length*(info.samples+12000)/48000);
    assert.throws(()=>checkAudioGeometry(p.id,{...info,high:1234}));
    console.log(`PASS profile ${p.id}: ${p.low}–${p.high} Hz, ${info.capacity} frame bytes, ${(info.samples/48000).toFixed(3)} s/frame; matching PCM decodes, other profiles reject.`);
  }finally{[input,wave,output,shifted].forEach(ptr=>m._free(ptr));}
}
for(const bad of [-1,3,99]){
  assert.equal(m._qaudio_profile_capacity(bad),-1);assert.equal(m._qaudio_profile_samples(bad),-1);
  assert.equal(m._qaudio_profile_encode(bad,0,0,0,0),-1);
  assert.equal(m._qaudio_profile_decode(bad,0,0,0,0),-1);
}
assert.equal(m._qaudio_profile_capacity(0),cap,'original full-band format unchanged');
assert.equal(m._qaudio_profile_samples(0),samples);
// Execute the actual public Worker handler against the actual WASM, without
// microphone/device claims. This catches stale exports and profile propagation.
const workerSource=(await readFile(new URL('../public/audio-codec/worker.js',import.meta.url),'utf8')).replace(/^import makeCodec[^\n]*\n/,'');
for(const p of audioProfiles){
  const messages=[],self={};
  new Function('makeCodec','self','postMessage',workerSource)(()=>Promise.resolve(m),self,data=>messages.push(data));
  await self.onmessage({data:{type:'init',profile:p.id}});
  const info=messages.pop();assert.equal(info.type,'ready');assert.equal(info.high,p.high);
  const pieces=audioFrames(link,'message',info.capacity);
  await self.onmessage({data:{type:'encode',frames:[pieces[0]]}});
  const encoded=messages.pop();assert.equal(encoded.type,'encoded');assert.equal(encoded.pcm.length,info.samples+12000);
  await self.onmessage({data:{type:'decode',pcm:encoded.pcm}});
  assert.equal(messages.find(x=>x.type==='frame')?.frame,pieces[0]);
  messages.length=0;
  await self.onmessage({data:{type:'init',profile:123}});
  assert.equal(messages.at(-1).type,'error');
}
const swift=await readFile(new URL('../modules/qyveil-ratchet-probe/ios/QyveilAudioModule.swift',import.meta.url),'utf8');
assert.match(swift,/Constants\(\["version": 2\]\)/);
for(const method of ['profileInfo','playProfile','listenProfile'])assert.ok(swift.includes(`AsyncFunction("${method}")`));
assert.match(swift,/qaudio_profile_decode\(profile/);
console.log('PASS: bounded profile catalog, unchanged full-band ABI, real Worker/WASM configuration, packet accounting and native profile wiring. Native checks are source-only.');

async function deviceFixture(native){
  const output=await build({entryPoints:[new URL('../lib/audio/device.ts',import.meta.url).pathname],
    bundle:true,platform:'node',format:'cjs',write:false,
    plugins:[{name:'native-boundary',setup(b){
      b.onResolve({filter:/^(react-native|expo)$/},a=>({path:a.path,namespace:'fixture'}));
      b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='react-native'
        ?`export const Platform={OS:'ios'};`:`export const requireOptionalNativeModule=()=>globalThis.__profileNative;`,loader:'js'}));
    }}]});
  globalThis.__profileNative=native;
  const module={exports:{}};
  try{new Function('module','exports','require',output.outputFiles[0].text)(module,module.exports,createRequire(import.meta.url));}
  finally{delete globalThis.__profileNative;}
  return module.exports;
}
const calls=[],native={
  version:2,capacity:async()=>512,stop:async()=>calls.push('stop'),
  profileInfo:async id=>({capacity:m._qaudio_profile_capacity(id),samples:m._qaudio_profile_samples(id),low:m._qaudio_profile_low(id),high:m._qaudio_profile_high(id)}),
  playProfile:async(frames,id)=>calls.push(['play',id,frames.length]),
  listenProfile:async id=>calls.push(['listen',id]),
  addListener:()=>({remove:()=>calls.push('remove')}),
};
const adapter=await deviceFixture(native);
assert.equal(adapter.audioProfilesAvailable,true);
for(const p of audioProfiles){
  const d=adapter.audioDevice(()=>{});
  const capacity=await d.prepare(p.id);assert.equal(capacity,m._qaudio_profile_capacity(p.id));
  assert.equal(d.info().high,p.high);
  const pieces=audioFrames(link,'message',capacity);
  await d.play(pieces);assert.deepEqual(calls.at(-1),['play',p.id,pieces.length]);
  await d.listen();assert.deepEqual(calls.at(-1),['listen',p.id]);
  await assert.rejects(d.prepare(99),/Unsupported audio profile/);
  await d.stop();
}
const legacy=await deviceFixture({...native,version:1,play:async()=>calls.push('legacy-play'),listen:async()=>{}});
assert.equal(legacy.audioProfilesAvailable,false);assert.equal(legacy.audioAvailable,true);
const old=legacy.audioDevice(()=>{});await assert.rejects(old.prepare(1),/New native audio build/);
assert.equal(await old.prepare(0),512);await old.play(frames);assert.equal(calls.at(-1),'legacy-play');await old.stop();
let release;
native.profileInfo=()=>new Promise(resolve=>{release=resolve;});
const stale=adapter.audioDevice(()=>{}),pending=stale.prepare(2);
await new Promise(resolve=>setImmediate(resolve));
const next=adapter.audioDevice(()=>{});
release({capacity:256,samples:101888,low:600,high:4000});
await assert.rejects(pending,/stopped/,'late profile info cannot revive an interrupted session');
await next.stop();
console.log('PASS: actual native adapter selects every profile, keeps old builds full-band-only, rejects invalid IDs and discards stale preparation. Native module boundary mocked.');
