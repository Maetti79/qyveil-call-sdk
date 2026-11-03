import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const records = new Map(), keys = new Map();
let failRemove = false;
globalThis.__avatars = {
  storage: {
    getItem: async key => records.get(key) ?? null,
    setItem: async (key, value) => { records.set(key, value); },
    removeItem: async key => { records.delete(key); },
    multiRemove: async list => {
      if (failRemove) { failRemove = false; throw new Error('interrupted delete'); }
      list.forEach(key => records.delete(key));
    },
  },
  keys: {
    getItemAsync: async key => keys.get(key) ?? null,
    setItemAsync: async (key, value) => { keys.set(key, value); },
    deleteItemAsync: async key => { keys.delete(key); },
  },
  random: length => new Uint8Array(randomBytes(length)),
};
try {
  const bundle = await build({
    entryPoints: [new URL('../lib/contact-avatars.ts', import.meta.url).pathname],
    bundle: true, write: false, platform: 'node', format: 'esm', logLevel: 'silent',
    plugins: [{ name: 'avatar-storage', setup(b) {
      b.onResolve({ filter: /^(@react-native-async-storage\/async-storage|expo-crypto|expo-secure-store|\.\/key-storage)$/ },
        args => ({ path: args.path, namespace: 'avatar-mock' }));
      b.onLoad({ filter: /.*/, namespace: 'avatar-mock' }, args => ({
        contents: args.path.includes('async-storage') ? 'export default globalThis.__avatars.storage;'
          : args.path === 'expo-crypto' ? 'export const getRandomBytes=globalThis.__avatars.random;'
          : args.path === 'expo-secure-store' ? 'export const WHEN_UNLOCKED_THIS_DEVICE_ONLY="device-only";'
          : 'export const {getItemAsync,setItemAsync,deleteItemAsync}=globalThis.__avatars.keys;',
      }));
    } }],
  });
  const avatar = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
  const a = 'a'.repeat(32), b = 'b'.repeat(32);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...randomBytes(64)]).toString('base64');
  await avatar.saveContactAvatar(a, jpeg);
  assert.equal(await avatar.loadContactAvatar(a), `data:image/jpeg;base64,${jpeg}`);
  assert.ok(!records.get('qyveil.contact-avatar.v1:' + a).includes(jpeg), 'plaintext is never persisted');
  records.set('qyveil.contact-avatar.v1:' + b, records.get('qyveil.contact-avatar.v1:' + a));
  await assert.rejects(() => avatar.loadContactAvatar(b), 'ciphertext is contact-bound');
  records.delete('qyveil.contact-avatar.v1:' + b);
  await avatar.saveContactAvatar(b, jpeg);
  await avatar.removeContactAvatar(a);
  assert.equal(await avatar.loadContactAvatar(a), null);
  assert.equal(await avatar.loadContactAvatar(b), `data:image/jpeg;base64,${jpeg}`);
  await assert.rejects(() => avatar.saveContactAvatar('0'.repeat(32), jpeg), /Invalid contact/);
  await assert.rejects(() => avatar.saveContactAvatar(a, Buffer.from('not a jpeg').toString('base64')), /Only JPEG/);
  failRemove = true;
  await assert.rejects(() => avatar.clearContactAvatars(), /interrupted delete/);
  assert.equal(await avatar.loadContactAvatar(b), `data:image/jpeg;base64,${jpeg}`, 'failed cleanup remains retryable');
  await avatar.clearContactAvatars();
  assert.equal(records.size, 0);
  assert.equal(keys.size, 0);
  assert.equal(await avatar.loadContactAvatar(b), null);
  const panic = readFileSync(new URL('../lib/panic-pin.ts', import.meta.url), 'utf8');
  assert.ok(panic.indexOf('await clearContactAvatars()') < panic.indexOf("await native!.panicFinish()"));
  const ui = readFileSync(new URL('../components/RatchetScreen.tsx', import.meta.url), 'utf8');
  assert.ok(ui.includes('epoch !== imagePick.current'), 'late picker cannot restore photos after lock/panic');
  assert.ok(ui.indexOf('testID="pair-personal-notes"') < ui.indexOf('contacts.map(p =>'), 'notes stay first');
  console.log('PASS: local avatar encryption, contact binding, replace/remove, Panic cleanup/retry, no notes avatar and picker lifecycle guards. Native Keychain is mocked; device acceptance remains separate.');
} finally { delete globalThis.__avatars; }
