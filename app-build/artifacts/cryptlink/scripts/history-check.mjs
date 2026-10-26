import assert from 'node:assert/strict';
import { validateHistory, validateProtectedRecord } from '../lib/history.ts';

const id = 'A'.repeat(22);
const protectedRecord = JSON.stringify({ v: 1, platform: 'ios', id: `${id}.outgoing.${id}`, cipher: 'native-ciphertext' });
const outgoing = { id, connection: id, createdAt: 1, direction: 'outgoing', status: 'prepared', record: protectedRecord };
assert.deepEqual(validateHistory(outgoing), outgoing);
assert.throws(() => validateHistory({ ...outgoing, text: 'Must never enter React state' }));
assert.throws(() => validateHistory({ ...outgoing, hiddenText: 'Must never enter React state' }));
assert.throws(() => validateHistory({ ...outgoing, record: JSON.stringify({ v: 1, platform: 'ios', id, text: 'Plaintext' }) }));
assert.throws(() => validateHistory({ ...outgoing, record: undefined }));
const incoming = { id, connection: id, createdAt: 1, direction: 'incoming', status: 'pending', packet: { v: 1, connection: id, sender: id, recipient: id, nonce: id, cipher: id } };
assert.deepEqual(validateHistory(incoming), incoming);
assert.throws(() => validateHistory({ ...incoming, packet: { ...incoming.packet, text: 'Not authenticated' } }));
assert.throws(() => validateHistory({ ...incoming, record: protectedRecord }));
assert.throws(() => validateProtectedRecord(JSON.stringify({ v: 1, platform: 'web', id, cipher: 'x' })));
assert.ok(validateProtectedRecord(JSON.stringify({ v: 1, platform: 'android', id, cipher: 'x', nonce: 'x', wrappedKey: 'x' })));
console.log('History schema checks passed: no plaintext fields, protected-record shapes, pending/unverified packets. This does NOT test native biometrics or timers.');