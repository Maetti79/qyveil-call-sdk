import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { indexedDB } from 'fake-indexeddb';

globalThis.indexedDB = indexedDB;
const root = new URL('../', import.meta.url);
async function compile(file) {
  const result = await build({
    entryPoints: [new URL(file, root).pathname], bundle: true, write: false,
    platform: 'node', format: 'esm', logLevel: 'silent',
  });
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
}
const { enqueueWeb, listWeb, removeWeb, clearWeb } = await compile('lib/transport/inbox-web.ts');
const { inboxPacket } = await compile('lib/transport/packet.ts');
const { inboxImporter, drainInbox } = await compile('lib/transport/import-inbox.ts');
const connection='a'.repeat(32);
const packet=JSON.stringify({domain:'qyveil-messages-mls3',version:3,suite:82,connection,body:'Y2lwaGVydGV4dA'});
for (const bad of ['', '{}', 'null', '[]', JSON.stringify({...JSON.parse(packet),text:'plaintext'}),
  JSON.stringify({...JSON.parse(packet),role:'offer'}), packet.replace(connection,'../../bad'),
  packet.replace('"version":3','"version":true'), packet.replace('"suite":82','"suite":true'),
  packet.replace('Y2lwaGVydGV4dA','contains+padding='), ' '.repeat(24577)]) {
  assert.throws(()=>inboxPacket(bad),'invalid input cannot enter the ciphertext inbox');
}
assert.equal(inboxPacket(packet).packet,packet,'exact received bytes are preserved');
const duplicateKey=packet.replace('"version":3','"version":2,"version":3');
assert.equal(inboxPacket(duplicateKey).packet,duplicateKey,'queue never repairs duplicate keys before engine validation');
await clearWeb();
try {
  // Every call opens and closes the database; this exercises reopen durability.
  const first=await enqueueWeb(packet);
  assert.equal(first.id.length,64);
  assert.equal((await listWeb())[0].packet,packet);
  assert.deepEqual(await enqueueWeb(packet),first,'duplicate preserves original arrival time');
  const results=await Promise.all(Array.from({length:8},()=>enqueueWeb(packet)));
  assert.ok(results.every(r=>r.id===first.id));
  assert.equal((await listWeb()).length,1,'concurrent duplicate writes are atomic');
  const importer=inboxImporter({enqueue:enqueueWeb,remove:removeWeb});
  await assert.rejects(importer({operation:'Import',packet,received_at:Date.now()+99999},async()=>{throw Error('PIN locked')}));
  assert.equal((await listWeb()).length,1,'locked/failed core import retains ciphertext');
  let request;
  await importer({operation:'Import',packet,received_at:Date.now()+99999},async value=>{request=value;return {duplicate:false};});
  assert.equal(request.received_at,first.receivedAt,'delayed import preserves original local receive time');
  assert.equal((await listWeb()).length,0,'remove only follows successful core commit');
  const before=await enqueueWeb(packet);
  let commits=0;
  const interrupted=inboxImporter({enqueue:enqueueWeb,remove:async()=>{throw Error('interrupted after commit');}});
  await assert.rejects(interrupted({operation:'Import',packet},async()=>{commits++;return {};}));
  assert.equal((await listWeb()).length,1,'crash after engine commit leaves retryable entry');
  await importer({operation:'Import',packet},async value=>{
    assert.equal(value.received_at,undefined,'old native engines never receive an unsupported timestamp field');
    commits++;return {duplicate:true};
  });
  assert.equal(commits,2);
  assert.equal((await listWeb()).length,0);
  assert.ok(before.receivedAt>0);
  // Quotas cannot be bypassed through concurrent transactions.
  const unique=i=>JSON.stringify({...JSON.parse(packet),body:Buffer.from('ciphertext-'+i).toString('base64url')});
  await Promise.all(Array.from({length:128},(_,i)=>enqueueWeb(unique(i))));
  await assert.rejects(enqueueWeb(unique(128)),'per-contact quota fails closed');
  assert.equal((await listWeb()).length,128);
  await clearWeb(connection);
  assert.equal((await listWeb()).length,0,'retiring a contact removes only its queue');
  for(let n=0;n<4;n++){
    const id=String(n).repeat(32);
    await Promise.all(Array.from({length:128},(_,i)=>enqueueWeb(unique(i).replace(connection,id))));
  }
  assert.equal((await listWeb()).length,512);
  await assert.rejects(enqueueWeb(packet),'total quota fails closed');
  await clearWeb('0'.repeat(32));
  assert.equal((await listWeb()).length,384,'other contacts are preserved');
  await clearWeb();
  // No key access or plaintext; use the ACTUAL shipped PQ engine for import.
  const source=await readFile(new URL('public/ratchet-wasm/qyveil_lab.js',root),'utf8');
  const wasm=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
  await wasm.default({module_or_path:await readFile(new URL('public/ratchet-wasm/qyveil_lab_bg.wasm',root))});
  const A=new wasm.BrowserLab(true), B=new wasm.BrowserLab(true);
  const operations=[];
  const core=(engine,value)=>{operations.push(value.operation);return JSON.parse(engine.request(JSON.stringify(value)));};
  try{
    const offer=core(A,{operation:'Offer',production:true});
    const answer=core(B,{operation:'Join',bundle:offer.bundle});
    const ready=core(A,{operation:'Answer',id:offer.id,bundle:answer.bundle});
    core(A,{operation:'Confirm',id:offer.id,code:ready.code});
    core(B,{operation:'Confirm',id:answer.id,code:answer.code});
    const send=core(A,{operation:'Send',id:offer.id,operation_id:'b'.repeat(32),text:'Queue privacy fixture',created_at:Date.now(),reply_to:null});
    const received=await enqueueWeb(send.packet);
    assert.ok(!received.packet.includes('Queue privacy fixture'));
    const contacts=core(B,{operation:'List'}).connections;
    let live=false;
    const drain=()=>drainInbox({list:listWeb,contacts,live:()=>live,commit:value=>importer(value,async req=>core(B,req))});
    assert.deepEqual(await drain(),{imported:0,deferred:1},'locked bridge imports nothing');
    assert.equal(core(B,{operation:'List'}).connections[0].pending.length,0);
    live=true;
    assert.deepEqual(await drain(),{imported:1,deferred:0},'unlocked bridge imports queued ciphertext');
    const peer=core(B,{operation:'List'}).connections[0];
    assert.equal(peer.pending.length,1);
    assert.equal(peer.message_times[peer.pending[0]],received.receivedAt);
    assert.equal(operations.includes('Read'),false,'neither queue nor unlocked bridge decrypts');
    // Simulate receipt loss: replay the original packet after a successful import.
    await enqueueWeb(send.packet); await drain();
    assert.equal(core(B,{operation:'List'}).connections[0].pending.length,1,'lost receipt retry never displays twice');
    assert.equal((await listWeb()).length,0);
    await enqueueWeb(packet);
    assert.deepEqual(await drain(),{imported:0,deferred:1},'unknown contact never creates a connection');
  }finally{A.free();B.free();}
}finally{await clearWeb();}
const native=await readFile(new URL('modules/qyveil-ratchet-probe/ios/QyveilTransportInboxModule.swift',root),'utf8');
assert.match(native,/synchronous=FULL/);
assert.match(native,/fullfsync=ON/);
assert.match(native,/BEGIN IMMEDIATE/);
assert.match(native,/isExcludedFromBackup = true/);
assert.match(native,/completeUntilFirstUserAuthentication/);
assert.doesNotMatch(native,/ratchetRead|unlockKeys|NativeVaultOwner|PinMessageStore|WhenPasscodeSet/,'ciphertext queue cannot access PIN/decryption keys');
const bridge=await readFile(new URL('components/TransportInboxBridge.tsx',root),'utf8');
assert.doesNotMatch(bridge,/operation:\s*['"]Read['"]/);
console.log('PASS: fake-indexeddb transactions, reopen, duplicates, quotas, failure/crash retention, first receive time, contact deletion and real PQ ciphertext-only import. Native assertions are source checks, not signed-device proof.');
