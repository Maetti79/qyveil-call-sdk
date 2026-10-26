import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = await build({
  entryPoints: [path.join(root, 'lib/pin-storage.ts')],
  bundle: true, write: false, format: 'cjs', platform: 'node',
  plugins: [{ name: 'native-contract', setup(b) {
    b.onResolve({ filter: /^(expo|react-native)$/ }, a => ({ path: a.path, namespace: 'test' }));
    b.onLoad({ filter: /.*/, namespace: 'test' }, a => ({
      contents: a.path === 'expo'
        ? 'export const requireOptionalNativeModule = () => globalThis.native;'
        : 'export const Platform = { OS: globalThis.platform };',
    }));
  }}],
});
for (const version of [undefined, 1, 2, 3, 4]) {
  const calls = [];
  const native = version === undefined ? null : {
    pinStorageVersion: () => version,
    ratchetPinProtected: async () => true,
    ratchetUnlock: async p => { calls.push(['unlock', p]); },
    ratchetChangePin: async (p, next) => { calls.push(['change', p, next]); },
    ratchetLock: async () => { calls.push(['lock']); },
  };
  const context = { module: { exports: {} }, native, platform: 'ios' };
  vm.runInNewContext(output.outputFiles[0].text, context);
  const api = context.module.exports;
  if (version === 4) {
    assert.equal(await api.pinStorageProtected(), true);
    await api.unlockPinStorage('01234567');
    await api.changePinStorage('01234567', '87654321');
    native.ratchetUnlock = async () => { throw new Error('device secret missing'); };
    await assert.rejects(api.unlockPinStorage('01234567'), /device secret missing/);
    assert.deepEqual(calls, [['unlock', '01234567'], ['change', '01234567', '87654321']]);
  } else {
    await assert.rejects(api.pinStorageProtected(), /neue iPhone-Version/);
    await assert.rejects(api.unlockPinStorage('01234567'), /neue iPhone-Version/);
    await assert.rejects(api.changePinStorage('01234567', '87654321'), /neue iPhone-Version/);
    assert.equal(calls.length, 0);
  }
  await api.lockPinStorage();
  if (version !== undefined) assert.deepEqual(calls.at(-1), ['lock']);
}
const web = { module: { exports: {} }, native: null, platform: 'web' };
vm.runInNewContext(output.outputFiles[0].text, web);
assert.equal(await web.module.exports.pinStorageProtected(), false);
await web.module.exports.unlockPinStorage('01234567');
console.log('PASS: actual JS adapter requires native v4, retains old-binary locking, propagates failures, separates web.');

// Source tripwires only: these DO NOT compile or execute Swift/Security/CryptoKit.
const ios = path.join(root, 'modules/qyveil-ratchet-probe/ios');
const secret = await readFile(path.join(ios, 'DeviceBindingSecret.swift'), 'utf8');
const envelope = await readFile(path.join(ios, 'PinMessageStore.swift'), 'utf8');
const lifecycle = await readFile(path.join(ios, 'IsolatedRatchetLab.swift'), 'utf8');
assert.match(secret, /SecRandomCopyBytes\(kSecRandomDefault, 32/);
assert.match(secret, /kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly/);
assert.match(secret, /kSecAttrSynchronizable as String: false/);
assert.match(secret, /guard let key = try load\(\) else \{ throw DeviceBindingError.missing \}/);
assert.match(envelope, /envelope.v == 2/);
assert.match(envelope, /AES.GCM.seal\(inner.*authenticating: deviceAAD/);
assert.match(envelope, /AES.GCM.open\(box.*authenticating: deviceAAD/);
assert.match(envelope, /wrapMessageKey\(pin: pin/);
assert.match(envelope, /unwrapMessageKey\(pin: pin/);
assert.doesNotMatch(envelope, /record.count == 32|needsDeviceBinding|forMigration/);
assert.match(envelope, /newStore\s*\? DeviceBindingSecret.forNewStore\(\) : DeviceBindingSecret.requireExisting\(\)/);
assert.match(lifecycle, /!FileManager.default.fileExists\(atPath: location.path\)/);
assert.match(lifecycle, /self.keyEpoch == generation, self.active\(\)/);
assert.ok(lifecycle.indexOf('DeviceBindingSecret.erase()') > lifecycle.indexOf('SecItemDelete('));
console.log('PASS: native source contracts. NOT VERIFIED: native compilation, Keychain protection, fresh setup, PIN change or device-code removal on iOS.');