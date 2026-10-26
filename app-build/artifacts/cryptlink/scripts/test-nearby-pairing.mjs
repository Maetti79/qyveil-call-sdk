import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const root = path.resolve(import.meta.dirname, '..');
const temp = await mkdtemp(path.join(tmpdir(), 'qyveil-hybrid-'));
let a, b;
try {
  const file = path.join(temp, 'gate.mjs');
  await build({entryPoints:[path.join(root,'lib/nearby-pairing.ts')],outfile:file,bundle:true,platform:'node',format:'esm'});
  const {createPairingProof:proof,stageNearbyPairing:stage,verifyNearbyPairing:verify,discardNearbyPairing:drop} = await import(pathToFileURL(file));
  const source = await readFile(path.join(root,'public/ratchet-wasm/qyveil_lab.js'),'utf8');
  const wasm = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  await wasm.default({module_or_path:await readFile(path.join(root,'public/ratchet-wasm/qyveil_lab_bg.wasm'))});
  a = new wasm.BrowserLab(true); b = new wasm.BrowserLab(true);
  const calls = [];
  const request = engine => async value => {calls.push(value.operation); return JSON.parse(engine.request(JSON.stringify(value)));};
  const A = request(a), B = request(b);
  const link = raw => 'cryptlink://message?packet='+encodeURIComponent(raw);
  const offer = await A({operation:'Offer',production:true});
  calls.length=0;
  const s=stage(link(offer.bundle),'offer',undefined,100,1000);
  assert.deepEqual(calls,[],'receipt/staging cannot call the engine');
  assert.deepEqual(Object.keys(s).sort(),['connection','kind'],'no received fingerprint is exposed as a verification QR');
  const q=proof(offer.bundle);
  assert.ok(q.length<200,'one small QR, not multipart pairing data');
  for (const bad of [q+'x',q.replace('offer','answer'),q.slice(0,-1)+(q.endsWith('0')?'1':'0')]) {
    await assert.rejects(verify(s,bad,B,110,1010));
    assert.deepEqual(calls,[],'wrong camera proof must never reach Join/Confirm');
  }
  const expired=stage(link(offer.bundle),'offer',undefined,100,1000);
  await assert.rejects(verify(expired,q,B,120100,121000));
  const backwards=stage(link(offer.bundle),'offer',undefined,100,1000);
  await assert.rejects(verify(backwards,q,B,99,1010));
  const wallBack=stage(link(offer.bundle),'offer',undefined,100,1000);
  await assert.rejects(verify(wallBack,q,B,110,999));
  const cancelled=stage(link(offer.bundle),'offer',undefined,100,1000);drop(cancelled);
  await assert.rejects(verify(cancelled,q,B,110,1010));
  await assert.rejects(verify({kind:'offer',connection:s.connection},q,B,110,1010));
  assert.deepEqual(calls,[]);
  const altered=offer.bundle+' ';
  const changed=stage(link(altered),'offer',undefined,100,1000);
  await assert.rejects(verify(changed,q,B,110,1010),'raw-byte changes are not canonicalized away');
  assert.throws(()=>stage(link(offer.bundle),'answer','0'.repeat(32)));
  assert.throws(()=>stage('https://example.invalid/?packet=x','offer'));
  assert.throws(()=>stage(link(offer.bundle)+'&packet=x','offer'));
  assert.throws(()=>stage(link(offer.bundle)+'#fragment','offer'));
  assert.throws(()=>stage('cryptlink://message?packet='+'x'.repeat(32768),'offer'));
  assert.throws(()=>proof(JSON.stringify({...JSON.parse(offer.bundle),domain:'qyveil-isolated-test-olm2'})));
  const answer=await verify(s,q,B,110,1010);
  assert.equal(answer.confirmed,true);
  assert.deepEqual(calls,['Join','Confirm']);
  calls.length=0;
  await assert.rejects(verify(s,q,B,110,1010));assert.deepEqual(calls,[],'proof stage is single-use');
  const ans=stage(link(answer.bundle),'answer',offer.id,100,1000);
  await assert.rejects(verify(ans,q,A,110,1010));assert.deepEqual(calls,[]);
  const ready=await verify(ans,proof(answer.bundle),A,110,1010);
  assert.equal(ready.confirmed,true);assert.deepEqual(calls,['Answer','Confirm']);
  const sent=await A({operation:'Send',id:ready.id,operation_id:'1'.repeat(32),text:'Hybrid hello',created_at:1700000000000,reply_to:null});
  const incoming=await B({operation:'Import',packet:sent.packet});
  assert.equal((await B({operation:'Read',id:ready.id,receipt:incoming.receipt})).text,'Hybrid hello');
  const reply=await B({operation:'Send',id:ready.id,operation_id:'2'.repeat(32),text:'Hybrid reply',created_at:1700000000001,reply_to:null});
  const returned=await A({operation:'Import',packet:reply.packet});
  assert.equal((await A({operation:'Read',id:ready.id,receipt:returned.receipt})).text,'Hybrid reply');
  // A matching fingerprint is still not enough: the existing engine authenticates.
  const c = new wasm.BrowserLab(true);
  try {
    const corrupt = JSON.parse(offer.bundle);
    // Mutate actual signed bundle content without replacing its fingerprint check.
    assert.equal(typeof corrupt.data,'string');
    assert.ok(corrupt.data.length>100);
    const at=Math.floor(corrupt.data.length/2);
    corrupt.data=corrupt.data.slice(0,at)+(corrupt.data[at]==='0'?'1':'0')+corrupt.data.slice(at+1);
    const raw=JSON.stringify(corrupt), badStage=stage(link(raw),'offer',undefined,100,1000);
    calls.length=0;
    await assert.rejects(verify(badStage,proof(raw),request(c),110,1010));
    assert.deepEqual(calls,['Join'],'invalid engine transcript must never reach Confirm');
  } finally { c.free(); }
  console.log('PASS: real PQ WASM hybrid pairing, no engine calls before camera proof, exact-byte/role/id binding, bounds, expiry/clock rollback, cancellation, forged/single-use stages, engine-authentication rejection and bidirectional messages. No iPhone networking/camera claim.');
} finally {
  a?.free();b?.free();
  await rm(temp,{recursive:true,force:true});
}
