import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
const root=new URL('../',import.meta.url);
const source=await readFile(new URL('public/ratchet-wasm/qyveil_lab.js',root),'utf8');
const wasm=await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
await wasm.default({module_or_path:await readFile(new URL('public/ratchet-wasm/qyveil_lab_bg.wasm',root))});
const compiled=await build({entryPoints:[new URL('lib/message-time.ts',root).pathname],bundle:true,
  write:false,platform:'node',format:'esm',logLevel:'silent'});
const {shortMessageTime,chronologicalMessageIds}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const pending=['newest','tie-in','undated-in'],archives=['middle','oldest','tie-out','undated-out'];
const times={oldest:1000,middle:2000,'tie-in':3000,'tie-out':3000,newest:4000};
assert.deepEqual(chronologicalMessageIds(pending,archives,times),
  ['undated-in','undated-out','oldest','middle','tie-in','tie-out','newest'],
  'mix pending/received and archived/outgoing by time, not by source list; equal and unknown times stay stable');
assert.deepEqual(pending,['newest','tie-in','undated-in'],'sorting never mutates engine-owned lists');
assert.deepEqual(archives,['middle','oldest','tie-out','undated-out']);
assert.deepEqual(chronologicalMessageIds(pending,archives),[...pending,...archives],'no invented chronology when older engine has no timestamps');
assert.deepEqual(chronologicalMessageIds(['bad','good'],[],{bad:Infinity,good:1000}),['bad','good'],'invalid times remain undated');
const when=new Date(2026,9,22,14,32).getTime();
for(const english of [true,false]){
  assert.equal(shortMessageTime(when,english,when),'14:32');
  assert.ok(shortMessageTime(when,english,when+86400000).includes('14:32'),'older days also include the time');
  assert.notEqual(shortMessageTime(when,english,when+86400000),'14:32','include date for another day');
  assert.match(shortMessageTime(when,english,new Date(2027,9,22).getTime()),/2026/,'older years are unambiguous');
  for(const bad of [undefined,null,0,-1,NaN,Infinity,1.2,'123',4102444800001])
    assert.equal(shortMessageTime(bad,english,when),null,'never fabricate invalid/missing timestamps');
}
const A=new wasm.BrowserLab(true),B=new wasm.BrowserLab(true);
const request=(engine,value)=>JSON.parse(engine.request(JSON.stringify(value)));
const peer=engine=>request(engine,{operation:'List'}).connections[0];
let restored;
try{
  const offer=request(A,{operation:'Offer',production:true});
  const answer=request(B,{operation:'Join',bundle:offer.bundle});
  const ready=request(A,{operation:'Answer',id:offer.id,bundle:answer.bundle});
  request(A,{operation:'Confirm',id:offer.id,code:ready.code});
  request(B,{operation:'Confirm',id:answer.id,code:answer.code});
  assert.equal(peer(A).message_time_support,1);assert.deepEqual(peer(B).message_times,{});
  const operation_id='a'.repeat(32),received=when+60000;
  const send={operation:'Send',id:offer.id,operation_id,text:'Timestamp fixture',created_at:when,reply_to:null};
  const first=request(A,send);
  assert.equal(peer(A).message_times[operation_id],when,'outgoing time is captured at encryption');
  assert.equal(request(A,send).packet,first.packet,'send retry remains idempotent');
  const incoming=request(B,{operation:'Import',packet:first.packet,received_at:received});
  assert.equal(peer(B).message_times[incoming.receipt],received,'unopened message has local receive time without Read');
  assert.notEqual(peer(B).message_times[incoming.receipt],when,'receive time is not the sender clock');
  request(B,{operation:'Import',packet:first.packet,received_at:received+99999});
  assert.equal(peer(B).message_times[incoming.receipt],received,'duplicate import never rewrites first receipt time');
  restored=wasm.BrowserLab.restore(B.snapshot(),true);
  assert.equal(peer(restored).message_times[incoming.receipt],received,'timeline survives persisted state restoration');
  const plain=request(restored,{operation:'Read',id:answer.id,receipt:incoming.receipt});
  assert.equal(plain.text,'Timestamp fixture');assert.equal(plain.metadata.created_at,when,'wire sender metadata is unchanged');
  assert.equal(peer(restored).message_times[plain.id],received,'read/archive transition retains original local receipt time');
  assert.equal(peer(restored).message_times[incoming.receipt],undefined,'old receipt alias does not leak a stale timeline entry');
  request(restored,{operation:'DeleteMessage',id:answer.id,message:incoming.receipt});
  assert.deepEqual(peer(restored).message_times,{},'delete via receipt alias also removes archived time');
  request(A,{operation:'DeleteMessage',id:offer.id,message:operation_id});
  assert.deepEqual(peer(A).message_times,{},'outgoing deletion removes time');
  // Missing timestamps remain missing: import does not invent dates for old clients.
  const other=request(A,{...send,operation_id:'b'.repeat(32)});
  const unknown=request(B,{operation:'Import',packet:other.packet});
  assert.equal(peer(B).message_times[unknown.receipt],undefined);
  for(const received_at of [0,-1,1.5,4102444800001])
    assert.throws(()=>request(B,{operation:'Import',packet:other.packet,received_at}));
  const third=request(A,{...send,operation_id:'c'.repeat(32)});
  const pending=request(B,{operation:'Import',packet:third.packet,received_at:received});
  request(B,{operation:'DeleteMessage',id:answer.id,message:pending.receipt});
  assert.equal(peer(B).message_times[pending.receipt],undefined,'unopened deletion removes receive time');
  request(B,{operation:'Import',packet:third.packet,received_at:received+1});
  assert.equal(peer(B).message_times[pending.receipt],undefined,'deleted duplicates cannot resurrect a time');
  // The new optional field is not a migration: old snapshots remain readable
  // and get no retroactive dates assigned.
  const previous=JSON.parse(A.snapshot());
  const previousState=JSON.parse(previous.state);
  for(const value of Object.values(previousState.connections))delete value.message_times;
  previous.state=JSON.stringify(previousState);
  const old=wasm.BrowserLab.restore(JSON.stringify(previous),true);
  try{assert.deepEqual(peer(old).message_times,{});}finally{old.free();}
  console.log('PASS: real PQ WASM persists encrypted/received local times through snapshots and read/archive transitions; first receipt survives duplicates, cleanup covers pending/archived/outgoing deletes, missing times stay unknown; DE/EN local date/time formatting. No native device claim.');
}finally{A.free();B.free();restored?.free();}
