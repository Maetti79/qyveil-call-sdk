import assert from 'node:assert/strict';
import { takeProtectedSecret } from '../lib/protected-secret.ts';

const grant = { payload: JSON.stringify({ secret: 'encoded-key' }) };
const secret = takeProtectedSecret(grant, () => new Uint8Array(32).fill(7));
assert.equal(grant.payload, '');
assert.equal(secret.length, 32);
assert.equal(secret[0], 7);
secret.fill(0);
assert.ok(secret.every(byte => byte === 0));

for (const payload of ['invalid JSON', 'null', '{"text":"wrong record"}', '{"secret":42}', '{"secret":"key","text":"extra plaintext"}']) {
  const invalid = { payload };
  assert.throws(() => takeProtectedSecret(invalid, () => new Uint8Array(32)));
  assert.equal(invalid.payload, '', 'A failing parse must drop the bridge reference');
}
const decoderFailure = { payload: '{"secret":"invalid encoding"}' };
assert.throws(() => takeProtectedSecret(decoderFailure, () => { throw new Error('decode refused'); }));
assert.equal(decoderFailure.payload, '');
const wrongLength = new Uint8Array(31).fill(7);
const invalidLength = { payload: '{"secret":"short"}' };
assert.throws(() => takeProtectedSecret(invalidLength, () => wrongLength));
assert.equal(invalidLength.payload, '');
assert.ok(wrongLength.every(byte => byte === 0));
console.log('Secret cleanup checks passed: bridge references cleared on all parse/decode paths and invalid key buffers overwritten. No proof of JS string erasure or native biometric behavior.');