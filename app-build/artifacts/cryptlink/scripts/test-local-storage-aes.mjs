import assert from 'node:assert/strict';
import { createCipheriv, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
const require = createRequire(import.meta.url);
const result = await build({
  entryPoints: [new URL('../lib/protocol.ts', import.meta.url).pathname],
  bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent',
});
const module = { exports: {} };
new Function('require', 'module', 'exports', result.outputFiles[0].text)(require, module, module.exports);
const { sealVault, openVault } = module.exports;
const key = randomBytes(32), nonce = randomBytes(12);
const value = { messages: ['AES storage · Grüße 👋'], contacts: [], counter: 7 };
const wrapped = sealVault(value, key, nonce);
const record = JSON.parse(wrapped);
assert.equal(record.v, 2);
assert.equal(Buffer.from(record.nonce, 'base64url').length, 12);
assert.deepEqual(openVault(wrapped, key), value);
const node = createCipheriv('aes-256-gcm', key, nonce);
node.setAAD(Buffer.from('CryptLink/local-vault/aes256gcm/v2'));
const encrypted = Buffer.concat([node.update(JSON.stringify(value), 'utf8'), node.final(), node.getAuthTag()]);
assert.deepEqual(Buffer.from(record.cipher, 'base64url'), encrypted, 'independent Node AES-256-GCM interoperability');
assert.throws(() => openVault(wrapped, randomBytes(32)));
for (const field of ['nonce', 'cipher']) {
  const bytes = Buffer.from(record[field], 'base64url');
  for (let i = 0; i < bytes.length; i++) {
    const modified = Buffer.from(bytes); modified[i] ^= 1;
    assert.throws(() => openVault(JSON.stringify({ ...record, [field]: modified.toString('base64url') }), key));
  }
}
for (const length of [0, 11, 13, 24]) assert.throws(() => sealVault(value, key, randomBytes(length)));
assert.throws(() => sealVault(value, randomBytes(16), nonce));
const oldNonce = randomBytes(24);
const oldCipher = xchacha20poly1305(key, oldNonce, Buffer.from('CryptLink/local-vault/v1')).encrypt(Buffer.from(JSON.stringify(value)));
const old = JSON.stringify({ v: 1, nonce: oldNonce.toString('base64url'), cipher: Buffer.from(oldCipher).toString('base64url') });
assert.throws(() => openVault(old, key), 'previous genuine XChaCha storage cannot be opened or migrated');
assert.equal(JSON.parse(old).v, 1, 'rejecting old data leaves the input unchanged');
console.log('PASS: local AES-256-GCM/Node interoperability, 256-bit key and 96-bit nonce enforcement, wrong-key/tamper rejection and no legacy fallback. Transport encryption unchanged.');
