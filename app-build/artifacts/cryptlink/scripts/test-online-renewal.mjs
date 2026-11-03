// Real MLS/WASM state and the production coordinator under deterministic loss.
// No Apple background/CallKit or physical network qualification.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
const root = new URL('../', import.meta.url);
const source = await readFile(new URL('public/ratchet-wasm/qyveil_lab.js', root), 'utf8');
const wasm = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
await wasm.default({ module_or_path: await readFile(new URL('public/ratchet-wasm/qyveil_lab_bg.wasm', root)) });
const code = await build({
  stdin: { contents: `export * from './lib/renewal-coordinator'; export * from './lib/renewal-activity';`,
    resolveDir: root.pathname, loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node',
  plugins: [{ name: 'no-native-owner', setup(b) {
    b.onResolve({ filter: /(?:^|\/)ratchet-lab$/ }, () => ({ path: 'owner', namespace: 'fixture' }));
    b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
      contents: 'export const labRequest=()=>{throw Error("Unexpected global owner")};',
    }));
  } }],
});
const { renewalCoordinator, renewalActivity, RENEW_AFTER_MESSAGES } =
  await import('data:text/javascript;base64,' + Buffer.from(code.outputFiles[0].text).toString('base64'));
assert.equal(RENEW_AFTER_MESSAGES, 64);
let fixtures = 0;
function pair() {
  let engines = [new wasm.BrowserLab(true), new wasm.BrowserLab(true)];
  const req = (i, v) => JSON.parse(engines[i].request(JSON.stringify(v)));
  const offer = req(0, { operation: 'Offer', production: true });
  const answer = req(1, { operation: 'Join', bundle: offer.bundle });
  const id = offer.id, accepted = req(0, { operation: 'Answer', id, bundle: answer.bundle });
  for (let i=0;i<2;i++) req(i, { operation:'Confirm', id, code:accepted.code });
  let n=0, now=10000, frames=[], coordinators=[], faults=[0,0], busy=[false,false], live=[true,true];
  const held = [null,null], packets = [[],[]];
  const state = i => req(i,{operation:'RenewalStatus',id});
  const application = (i=0, read=true) => {
    const operation_id=(++n).toString(16).padStart(32,'0');
    const {packet}=req(i,{operation:'Send',id,operation_id,text:'private application',created_at:1,reply_to:null});
    const {receipt}=req(1-i,{operation:'Import',packet});
    req(i,{operation:'TransportDelivery',id,message:operation_id,state:'stored'});
    if(read)req(1-i,{operation:'Read',id,receipt});
    return {packet,receipt};
  };
  function start() {
    frames=[]; faults=[0,0];
    coordinators=[0,1].map(i=>renewalCoordinator({
      live:()=>live[i],busy:()=>busy[i],now:()=>now,
      randomId:()=> (++n+100000).toString(16).padStart(32,'0'),
      state:async()=>state(i),
      hold:op=>{assert.ok(!held[i]||held[i]===op);held[i]=op;return()=>{if(held[i]===op)held[i]=null;};},
      reserve:async op=>req(i,{operation:'ReserveRenewal',id,operation_id:op}),
      cancel:async op=>req(i,{operation:'CancelRenewal',id,operation_id:op}),
      complete:async op=>req(i,{operation:'CompleteRenewal',id,operation_id:op}),
      commit:async op=>{req(i,{operation:'UpdateKeys',id,operation_id:op,reservation:op});},
      resend:async(message,op)=>{
        const {packet}=req(i,{operation:'Resend',id,message});
        packets[i].push(packet);
        const imported=req(1-i,{operation:'Import',packet});
        assert.equal(imported.receipt,createHash('sha384').update(packet).digest('hex'));
        req(i,{operation:'TransportDelivery',id,message,state:'stored'});
        frames.push({to:1-i,value:{v:1,kind:'apply',operation:op,receipt:imported.receipt}});
      },
      process:async(receipt,op)=>{req(i,{operation:'ProcessControl',id,receipt,reservation:op});},
      send:value=>frames.push({to:1-i,value:JSON.parse(JSON.stringify(value))}),
      fault:()=>faults[i]++,
    }));
  }
  async function drive(rounds=1, drop=()=>false) {
    for(let round=0;round<rounds;round++){
      coordinators.forEach(c=>c.tick());
      await Promise.all(coordinators.map(c=>c.settled()));
      for(let turn=0;frames.length&&turn<25;turn++){
        const batch=frames;frames=[];
        for(const frame of batch)if(!drop(frame))coordinators[frame.to].receive(frame.value);
        await Promise.all(coordinators.map(c=>c.settled()));
      }
      now+=1000;
    }
  }
  function reopen() {
    coordinators.forEach(c=>c.close());
    engines=engines.map(e=>{const s=e.snapshot();e.free();return wasm.BrowserLab.restore(s,true);});
    start();
  }
  const close=()=>{coordinators.forEach(c=>c.close());engines.forEach(e=>e.free());};
  start();fixtures++;
  return {req,id,state,application,drive,reopen,close,busy,live,held,packets,
    faults:()=>faults, advance:ms=>now+=ms, coordinators:()=>coordinators};
}
{
  const f=pair();
  try {
    for(let n=0;n<64;n++)f.application(n%2);
    // Threshold is per sender, not fabricated from timeline retention.
    await f.drive(2);assert.equal(f.state(0).epoch, f.state(1).epoch);
    assert.equal(f.state(0).last,null);
    for(let n=0;n<32;n++)f.application();
    f.busy[0]=true;
    await f.drive(2);assert.equal(f.state(0).last,null,'active call defers rather than disconnects');
    assert.deepEqual(f.faults(),[0,0]);
    f.busy[0]=false;
    const epoch=f.state(0).epoch;
    await f.drive(12);
    for(const i of [0,1]){
      assert.equal(f.state(i).reservation,null);
      assert.equal(f.state(i).last.outcome,'completed');
      assert.equal(f.state(i).epoch,epoch+1);
      assert.equal(f.held[i],null);
    }
    assert.deepEqual(f.faults(),[0,0]);
    f.application(0);f.application(1);
  }finally{f.close();}
}
{
  const f=pair();
  try{
    for(let n=0;n<63;n++)f.application();
    const unread=f.application(0,false);
    await f.drive(3);
    assert.equal(f.state(0).reservation,null,'unread packets block cross-device readiness');
    f.req(1,{operation:'Read',id:f.id,receipt:unread.receipt});
    // Simulate a locked recipient, then foreground return.
    f.live[1]=false;
    f.coordinators()[0].receive({v:1,kind:'state',state:f.state(1)});
    await f.coordinators()[0].settled();
    await f.drive(2);f.advance(16000);await f.drive(1);
    assert.equal(f.state(0).last.outcome,'cancelled');
    assert.equal(f.state(0).reservation,null);
    f.live[1]=true;f.reopen();await f.drive(14);
    assert.equal(f.state(0).last.outcome,'completed');
    assert.deepEqual(f.faults(),[0,0]);
  }finally{f.close();}
}
for(const stop of ['commit-imported','ack-imported','receiver-released']){
  const f=pair();
  try{
    for(let n=0;n<64;n++)f.application();
    const epoch=f.state(0).epoch;
    const drop=frame=>stop==='commit-imported'
      ? frame.to===1&&frame.value.kind==='apply'
      : stop==='ack-imported' ? frame.to===0&&frame.value.kind==='apply'
      : frame.to===0&&frame.value.kind==='state'&&!frame.value.state.reservation
          &&frame.value.state.last?.outcome==='completed';
    await f.drive(5,drop);
    const before=f.packets.map(v=>[...v]);
    f.reopen();await f.drive(14);
    assert.deepEqual(f.faults(),[0,0],stop);
    for(const i of [0,1]){
      assert.equal(f.state(i).reservation,null,stop);
      assert.equal(f.state(i).epoch,epoch+1,stop);
      if(before[i].length&&f.packets[i].length>before[i].length){
        assert.ok(f.packets[i].every(p=>p===f.packets[i][0]),'only exact persisted packets retried');
      }
    }
    f.application(1);
  }finally{f.close();}
}
{
  const f=pair();
  try{
    f.coordinators()[0].receive({v:1,kind:'apply',operation:'x',receipt:'x'});
    await f.coordinators()[0].settled();
    assert.equal(f.faults()[0],1);
    assert.equal(f.state(0).reservation,null);
  }finally{f.close();}
}
renewalActivity.setUnlocked(true);renewalActivity.setForeground(true);
const call=renewalActivity.holdCall();
assert.throws(()=>renewalActivity.holdRenewal('contact','op'));
call();
const renewal=renewalActivity.holdRenewal('contact','op');
assert.throws(()=>renewalActivity.holdCall());
renewal();renewalActivity.holdCall()();
renewalActivity.setSystemPending(true);
assert.throws(()=>renewalActivity.holdRenewal('contact','op'));
renewalActivity.setSystemPending(false);renewalActivity.setUnlocked(false);
assert.throws(()=>renewalActivity.holdRenewal('contact','op'));
console.log(`PASS: ${fixtures} real-MLS coordinator scenarios: bilateral counters, 64-send threshold, busy calls, locked peer, safe timeout, three persisted crash/reconnect phases, exact retries, post-renewal application traffic and admission leases.`);
