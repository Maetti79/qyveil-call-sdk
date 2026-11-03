import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { indexedDB } from 'fake-indexeddb';
import { createPublicKey, verify, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import './test-transport-reconnect.mjs';

globalThis.indexedDB = indexedDB;
async function compile(file) {
  const result = await build({
    entryPoints: [new URL(file, import.meta.url).pathname],
    bundle: true, write: false, platform: 'node', format: 'esm', logLevel: 'silent',
  });
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
}
const { transportCredentials: credentials } = await compile('../lib/transport/credentials.web.ts');
const { TransportClient } = await compile('../lib/transport/client.ts');
const protocol = await compile('../../../lib/transport-protocol/src/index.ts');
const { requestProof, verifyProof } = await compile('../../api-server/src/transport/auth.ts');
const { TRANSPORT_PREFIX: prefix, SIGNALING_PATH, proofText, assertEncoded, parseSession } = protocol;
const hash = value => createHash('sha256').update(value).digest('base64url');
const nonce = Buffer.alloc(24, 1).toString('base64url');
const stamp = '1792680530713';
assert.equal(proofText('POST', prefix + '/transfers', stamp, nonce, hash('{}')),
  `QYVEIL-TRANSPORT-HTTP-1\nPOST\n/api/transport/v1/transfers\n${stamp}\n${nonce}\n${hash('{}')}`);
for (const [method, path] of [
  ['GET', prefix + '/transfers'], ['POST', prefix + '/transfers?q=x'],
  ['POST', prefix + '/transfers/'], ['POST', prefix + '/transfers\nx'],
  ['WSS', prefix + '/devices/register'], ['POST', '/evil' + prefix + '/transfers'],
]) assert.throws(() => proofText(method, path, stamp, nonce, hash('{}')));
for (const value of ['A'.repeat(42) + 'B', 'A'.repeat(43) + '=', '+'.repeat(43), 'A'.repeat(42)])
  assert.throws(() => assertEncoded(value, 32));
assertEncoded('A'.repeat(43), 32);
await credentials.erase();
assert.equal(await credentials.current(), null);
const [alice, duplicate] = await Promise.all([credentials.create(), credentials.create()]);
assert.deepEqual(alice, duplicate, 'concurrent browser creation preserves a single identity');
assert.deepEqual(await credentials.current(), alice, 'identity survives database close/reopen');
assert.equal(alice.address, createHash('sha256').update(Buffer.from(alice.publicKey, 'base64url')).digest('hex'));
const key = createPublicKey({
  key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(alice.publicKey, 'base64url')]),
  format: 'der', type: 'spki',
});
const body = '{"peer":"Unicode: ä 😀","exact":" bytes "}', path = prefix + '/transfers';
const proof = await credentials.proof(alice, 'POST', path, body);
assert(verify(null, requestProof('POST', path, proof.timestamp, proof.nonce, Buffer.from(body)),
  key, Buffer.from(proof.signature, 'base64url')), 'actual WebCrypto signature accepted by Node verifier');
verifyProof(proof, alice.publicKey, requestProof('POST', path, proof.timestamp, proof.nonce, Buffer.from(body)));
assert.throws(() => verifyProof(proof, alice.publicKey,
  requestProof('POST', path, proof.timestamp, proof.nonce, Buffer.from(body + ' '))));
const again = await credentials.proof(alice, 'POST', path, body);
assert.notEqual(proof.nonce, again.nonce, 'retry obtains a fresh secure nonce');
const challenge = Buffer.alloc(32, 2).toString('base64url');
const wsProof = await credentials.proof(alice, 'WSS', SIGNALING_PATH, challenge);
verifyProof(wsProof, alice.publicKey, requestProof('WSS', SIGNALING_PATH, wsProof.timestamp, wsProof.nonce, Buffer.from(challenge)));
assert.throws(() => verifyProof(wsProof, alice.publicKey,
  requestProof('WSS', SIGNALING_PATH, wsProof.timestamp, wsProof.nonce, Buffer.from('A'.repeat(43)))));
await assert.rejects(credentials.proof(alice, 'WSS', SIGNALING_PATH, 'bad'));
await assert.rejects(credentials.proof(alice, 'POST', path, 'x'.repeat(8193)));

// Prove non-extractable CryptoKey storage rather than trusting public metadata.
const db = await new Promise((resolve, reject) => {
  const request = indexedDB.open('qyveil-transport-credentials-v1', 1);
  request.onsuccess = () => resolve(request.result); request.onerror = reject;
});
const row = await new Promise(resolve => {
  const request = db.transaction('identity').objectStore('identity').get('device');
  request.onsuccess = () => resolve(request.result);
});
db.close();
assert.equal(row.privateKey.extractable, false);
await assert.rejects(crypto.subtle.exportKey('pkcs8', row.privateKey));

const bob = 'b'.repeat(64);
const session = { id: '00000000-0000-0000-0000-000000000001', peer: bob,
  expiresAt: Date.now() + 100_000, ttl: 100, iceServers: [] };
const calls = [];
let response = { registered: true };
const client = new TransportClient('https://transport.example', credentials, alice, async (url, init) => {
  calls.push({ url, init });
  const headers = init.headers;
  const proof = { address: headers['x-qyveil-device'], timestamp: headers['x-qyveil-time'],
    nonce: headers['x-qyveil-nonce'], signature: headers['x-qyveil-signature'] };
  verifyProof(proof, alice.publicKey, requestProof(init.method, new URL(url).pathname,
    proof.timestamp, proof.nonce, Buffer.from(init.body)));
  return Response.json(response);
});
await client.register();
response = { allowed: true }; await client.permission(bob, true);
response = { allowed: false }; await client.permission(bob, false);
response = { ...session, deliveryConfirmed: false, pushAttempted: false };
assert.deepEqual(await client.createTransfer(bob), session);
response = { ...session, peer: 'c'.repeat(64), deliveryConfirmed: false, pushAttempted: false };
await assert.rejects(client.createTransfer(bob), 'server cannot substitute a different peer');
response = { ...session, deliveryConfirmed: true, pushAttempted: true };
await assert.rejects(client.createTransfer(bob), 'server cannot turn push acceptance into delivery');
response = { updated: true, deliveryConfirmed: false }; await client.update(session.id, 'ready');
response = { sessions: [session] }; assert.deepEqual(await client.pending(), [session]);
const callId = 'c'.repeat(32);
response = {callId,ringAccepted:true,deliveryConfirmed:false};
await client.ring(bob,{callId,mode:'audio',expires:Date.now()+100000});
response = {callId,pending:true};
assert.equal(await client.callStatus(callId),true);
response = {ended:true}; await client.endCall(callId);
for (const suffix of ['/calls',`/calls/${callId}/status`,`/calls/${callId}/end`]) {
  const request = calls.find(c => c.url.endsWith(suffix));
  assert(request,`${suffix} must reach fetch through the actual signed client`);
}
assert(calls.every(c => c.init.redirect === 'error' && c.init.credentials === 'omit'
  && c.init.cache === 'no-store'), 'no cross-origin redirects or ambient cookie auth');
assert.equal(new Set(calls.map(c => c.init.headers['x-qyveil-nonce'])).size, calls.length);
for (const origin of ['http://example.com', 'https://example.com/api', 'https://user:pass@example.com', 'https://example.com/?q=x'])
  assert.throws(() => new TransportClient(origin, credentials, alice));
for (const bad of [{ ...session, expiresAt: 0 }, { ...session, id: 'bad' },
  { ...session, iceServers: [{ urls: ['https://evil.test'] }] }]) assert.throws(() => parseSession(bad));
const huge = new TransportClient('https://transport.example', credentials, alice,
  async () => new Response('x'.repeat(65537)));
await assert.rejects(huge.pending(), /too large/); huge.stop();
let finishRequest;
const late = new TransportClient('https://transport.example', credentials, alice,
  () => new Promise(resolve => { finishRequest = resolve; }));
const pending = late.pending();
while (!finishRequest) await new Promise(resolve => setTimeout(resolve, 1));
late.stop(); finishRequest(Response.json({ sessions: [] }));
await assert.rejects(pending, /stopped/, 'late fetch completion cannot revive stopped client');
client.stop(); await assert.rejects(client.register(), /stopped/);
await credentials.erase();
await assert.rejects(credentials.proof(alice, 'POST', path, '{}'), /changed/);
assert.equal(await credentials.current(), null, 'signing never recreates an erased key');
const replacement = await credentials.create();
assert.notEqual(replacement.address, alice.address);
await assert.rejects(credentials.proof(alice, 'POST', path, '{}'));
await credentials.erase();

await import('./test-transport-expiry.mjs');

const swift = await readFile(new URL('../modules/qyveil-ratchet-probe/ios/QyveilTransportCredentialsModule.swift', import.meta.url), 'utf8');
assert(swift.includes('kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly'));
assert(swift.includes('kSecAttrSynchronizable as String: false'));
assert(swift.includes('guard status == errSecSuccess'));
assert(!/\b(PinMessageStore|NativeVaultOwner|IsolatedRatchetLab)\b/.test(swift));
console.log('PASS: shared proof contract; actual Ed25519 WebCrypto/Node interoperability; exact bytes, challenge, nonce, origin and peer checks; non-extractable browser persistence; erase/replacement and late-response rejection. Native source checks only; no Swift/device/WebRTC/PQ contact-binding claim.');
