import assert from 'node:assert/strict';
import { pairingFrames, messageFrames, PairingCollector } from '../lib/pairing-frames.ts';
const value = 'cryptlink://message?packet=' + 'a'.repeat(22000);
const frames = pairingFrames(value);
assert(frames.length > 1 && frames.length <= 64);
const c = new PairingCollector();
for (const frame of frames.slice(1).reverse()) { assert.equal(c.accept(frame, 1), null); assert.equal(c.accept(frame, 1), null); }
assert.equal(c.accept(frames[0], 1), value);
assert.equal(c.received, 0);
c.accept(frames[0], 1);
assert.throws(() => c.accept(pairingFrames(value + 'b')[1], 2));
assert.equal(c.received, 0);
c.accept(frames[0], 1);
assert.throws(() => c.accept(frames[1], 120002));
const damaged = frames.map((f, i) => i === frames.length - 1 ? f.slice(0, -1) + 'z' : f);
assert.throws(() => { for (const f of damaged) c.accept(f, 1); });
assert.throws(() => c.accept('QVPAIR3|' + 'a'.repeat(64) + '|65|0|a'));
assert.throws(() => pairingFrames('a'.repeat(30721)));
assert.equal(new PairingCollector().accept('cryptlink://small'), 'cryptlink://small');
for (const size of [1, 900, 901, 1801, 22000, 30721, 32768]) {
  const packet = 'x'.repeat(size);
  const parts = messageFrames(packet);
  const receiver = new PairingCollector(true);
  let received = null;
  for (const part of parts.slice().reverse()) {
    received = receiver.accept(part, 10);
    if (received !== null) break;
    assert.equal(receiver.accept(part, 10), null, 'Duplicate frames do not advance progress');
  }
  assert.equal(received, packet, 'Reassemble the full message, including maximum-size links');
  assert.ok(parts.length <= 69);
}
const message = 'cryptlink://message?packet=' + 'b'.repeat(10000);
const messageParts = messageFrames(message);
const messages = new PairingCollector(true);
assert.throws(() => messages.accept(frames[0]));
assert.throws(() => new PairingCollector().accept(messageParts[0]));
messages.accept(messageParts[0], 1);
assert.throws(() => messages.accept(messageFrames(message + 'c')[1], 2));
assert.equal(messages.received, 0);
messages.accept(messageParts[0], 1);
assert.throws(() => messages.accept(messageParts[1], 120002));
const brokenMessage = messageParts.map((f, i) => i === messageParts.length - 1 ? f.slice(0, -1) + 'z' : f);
assert.throws(() => { for (const f of brokenMessage) messages.accept(f, 1); });
assert.throws(() => messageFrames('a'.repeat(32769)));
assert.throws(() => messageFrames('🔐'));
assert.equal(new PairingCollector(true).accept('cryptlink://small'), 'cryptlink://small');
console.log('PASS: bounded PQ pairing frames; reversed order, duplicates, mixed transfers, corruption, expiry and oversize rejection.');
console.log('PASS: message frames through 32768 bytes; separate namespace, duplicates, reverse order, corruption, expiry and oversize rejection.');
