// Isolated qualification probe, NOT a Qyveil protocol implementation.
// Pass the absolute path to an inspected, integrity-verified Node WASM entry.
// No app vaults, device keys, or network APIs are used.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { isAbsolute } from 'node:path';

const entry = process.argv[2];
if (!entry || !isAbsolute(entry)) throw new Error('Provide an absolute path to the inspected Node WASM entry.');
const library = await import(pathToFileURL(entry).href);
const { Account, Session } = library.Account ? library : library.default;
const allocated = [];
const track = value => { allocated.push(value); return value; };
try {
  const alice = track(new Account());
  const bob = track(new Account());
  bob.generateOneTimeKeys(1);
  const bobIdentity = JSON.parse(bob.identityKeys()).curve25519;
  const aliceIdentity = JSON.parse(alice.identityKeys()).curve25519;
  const otk = Object.values(JSON.parse(bob.oneTimeKeys()).curve25519)[0];
  bob.markKeysAsPublished();
  const sender = track(alice.createOutboundSession(bobIdentity, otk));
  const payload = JSON.stringify({
    v: 1, type: 'text', id: 'synthetic-probe', text: 'Offline: Grüße 🌍',
    metadata: { createdAt: 1700000000000, replyTo: 'synthetic-reference' },
  });
  const first = JSON.parse(sender.encrypt(payload));
  const inbound = track(bob.createInboundSession(first.body));
  assert.equal(inbound.senderIdentityKey, aliceIdentity);
  assert.equal(inbound.plaintext, payload);
  const receiver = track(inbound.takeSession());
  const reply = JSON.parse(receiver.encrypt('ack'));
  assert.equal(sender.decrypt(reply.type, reply.body), 'ack');

  const one = JSON.parse(sender.encrypt('one'));
  const two = JSON.parse(sender.encrypt('two'));
  assert.equal(receiver.decrypt(two.type, two.body), 'two');
  const restored = track(Session.fromPickle(receiver.pickle()));
  assert.equal(restored.decrypt(one.type, one.body), 'one');
  assert.throws(() => restored.decrypt(one.type, one.body));

  const three = JSON.parse(sender.encrypt('three'));
  const damaged = Buffer.from(three.body, 'base64');
  damaged[damaged.length - 1] ^= 1;
  const before = restored.pickle();
  assert.throws(() => restored.decrypt(three.type, damaged.toString('base64')));
  assert.equal(restored.pickle(), before);
  assert.equal(restored.decrypt(three.type, three.body), 'three');
  console.log('PASS: synthetic JSON roundtrip, peer identity extraction, bidirectional exchange, out-of-order delivery, pickle reload, duplicate rejection, failed-auth state preservation.');
  console.log('NOT VERIFIED: Qyveil integration, native binary behavior, browser packaging, authenticated QR setup, durable commits, backups, key erasure, or full-MAC support.');
} finally {
  for (const value of allocated.reverse()) {
    if (typeof value.free === 'function') value.free();
    else if (typeof value.close === 'function') value.close();
  }
}