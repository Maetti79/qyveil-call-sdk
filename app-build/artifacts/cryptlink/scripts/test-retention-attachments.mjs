import assert from 'node:assert/strict';
import { build } from 'esbuild';
const data = new Map();
let failRemove = false;
globalThis.__retentionStorage = {
  getItem: async key => data.get(key) ?? null,
  setItem: async (key, value) => data.set(key, value),
  multiRemove: async keys => {
    if (failRemove) { failRemove = false; throw new Error('simulated storage failure'); }
    for (const key of keys) data.delete(key);
  },
};
try {
  const result = await build({ stdin: { contents: `export * from './lib/image-attachments/store';
    export {sha384} from '@noble/hashes/sha2.js'; export {base64urlnopad} from '@scure/base';`,
    resolveDir: new URL('../', import.meta.url).pathname, loader: 'ts' },
    write: false, bundle: true, platform: 'node', format: 'esm', logLevel: 'silent',
    plugins: [{ name: 'ciphertext-storage', setup(b) {
      b.onResolve({ filter: /^@react-native-async-storage\/async-storage$/ }, () => ({ path: 'storage', namespace: 'mock' }));
      b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: 'export default globalThis.__retentionStorage;' }));
    } }] });
  const store = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
  const first = 'a'.repeat(32), other = 'b'.repeat(32), old = '1'.repeat(32), alias = '2'.repeat(32), fresh = '3'.repeat(32);
  const bytes = new Uint8Array([7, 8, 9]);
  const digest = store.base64urlnopad.encode(store.sha384(bytes));
  await store.putImage(first, old, digest, bytes);
  await store.putImage(first, alias, digest, bytes);
  await store.putImage(other, old, digest, bytes);
  await store.removeMessageImages(first, [old]);
  assert.equal(await store.imageForMessage(first, old), false);
  assert.equal(await store.imageForMessage(first, alias), true, 'retained alias keeps ciphertext');
  await store.removeMessageImages(first, [alias]);
  assert.equal(await store.imageForMessage(other, old), true, 'other contact not touched');
  assert.deepEqual(await store.imageBytes(other, digest), bytes, 'shared digest survives other references');
  const pending = new Uint8Array([1, 3, 5]);
  const pendingDigest = store.base64urlnopad.encode(store.sha384(pending));
  await store.putImage(first, fresh, pendingDigest, pending);
  await store.removeMessageImages(first, [old, alias]);
  assert.equal(await store.imageForMessage(first, fresh), true, 'prepared concurrent message is never swept');
  failRemove = true;
  await assert.rejects(() => store.removeMessageImages(other, [old]), /simulated storage failure/);
  assert.equal(await store.imageForMessage(other, old), true, 'failed byte removal retains retryable references');
  await store.removeMessageImages(other, [old]);
  assert.ok(!data.has('qyveil.image.v1:' + digest), 'last reference removes encrypted bytes');
  console.log('PASS: retention attachment references, shared digests, per-contact cleanup and concurrent prepared attachments.');
} finally { delete globalThis.__retentionStorage; }
