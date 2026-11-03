// Native SOURCE tripwires. No claim of Swift compilation or device execution.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
const root = new URL('../', import.meta.url);
const read = file => readFile(new URL(file, root), 'utf8');
const store = await read('modules/qyveil-ratchet-probe/ios/PinMessageStore.swift');
assert.match(store, /static func open[\s\S]*?NativePinAttempts\.verify/);
const gate = store.slice(store.indexOf('static func verify'));
assert.ok(gate.indexOf('try save(State(v: 1, failures: failures') < gate.indexOf('var key = try unwrap()'));
assert.match(gate, /key\.resetBytes[\s\S]*throw error/);
assert.match(store, /NSLock/);
assert.match(store, /ProcessInfo\.processInfo\.systemUptime/);
assert.doesNotMatch(store.slice(store.indexOf('enum NativePinAttempts')), /Date\(/);
assert.match(store, /\[0, 0, 5, 60, 1800, 7200, 43200\]/);
assert.match(store, /kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly/);
const lab = await read('modules/qyveil-ratchet-probe/ios/IsolatedRatchetLab.swift');
assert.match(lab, /PinMessageStore\.open\(record, pin: pin, allowPanic: panicLogin, onPanic: \{ usedPanicPIN = true \}\)/);
assert.match(lab, /guard !requireExisting \|\| record != nil else/);
assert.match(lab, /promise\.reject\("PIN_COOLDOWN"/);
assert.match(lab, /NativePinAttempts\.erase\(\)/);
// The explicit Read action remains; there is no redundant native confirmation.
const readDialog = lab.slice(lab.indexOf('func read('), lab.indexOf('// Called only after'));
assert.doesNotMatch(readDialog, /UIAlertController|UIAlertAction|present\(/);
assert.doesNotMatch(readDialog, /Experimental encryption|Experimentelle Verschlüsselung/);
assert.match(readDialog, /self\.epoch == generation, self\.active\(\)/);
assert.match(lab, /operation != "Read"/);
// Verify the ACTUALLY installed dependency, not just patch configuration.
const require = createRequire(new URL('package.json', root));
const pkg = path.dirname(require.resolve('expo-secure-store/package.json'));
const bridge = await readFile(path.join(pkg, 'ios/SecureStoreModule.swift'), 'utf8');
const getter = bridge.slice(bridge.indexOf('private func get('), bridge.indexOf('private func set('));
assert.ok(getter.indexOf('key.hasPrefix("cryptlink.vault-key.")') < getter.indexOf('searchKeyChain'));
assert.match(getter, /throw InvalidKeyException/);
const setter = bridge.slice(bridge.indexOf('private func set('), bridge.indexOf('private func update('));
assert.ok(setter.indexOf('key.hasPrefix("cryptlink.vault-key.")') < setter.indexOf('setItemQuery'));
assert.match(setter, /throw InvalidKeyException/);
const deletion = bridge.slice(bridge.indexOf('AsyncFunction("deleteValueWithKeyAsync")'), bridge.indexOf('Function("canUseBiometricAuthentication")'));
assert.ok(deletion.indexOf('key.hasPrefix("cryptlink.vault-key.")') < deletion.indexOf('SecItemDelete'));
assert.match(deletion, /throw InvalidKeyException/);
const erase = await read('modules/qyveil-ratchet-probe/ios/LegacyKeyErasure.swift');
assert.match(erase, /UIAlertController/);
assert.ok(erase.indexOf('style: .destructive') < erase.indexOf('SecItemDelete'));
for (const api of ['getValueWithKeyAsync', 'getValueWithKeySync']) {
  assert.match(bridge.slice(bridge.indexOf(`"${api}"`), bridge.indexOf(`"${api}"`) + 170), /get\(with: key, options: options\)/);
}
const provider = await read('providers/VaultProvider.tsx');
const nativeBranch = provider.slice(provider.indexOf("if (Platform.OS !== 'web')"), provider.indexOf('const raw = await AsyncStorage.getItem(STORE)'));
assert.match(nativeBranch, /return;/);
assert.doesNotMatch(nativeBranch, /openVault|setItemAsync\(KEY|removeItem/);
assert.match(nativeBranch, /qyveil\.display-preferences\.v1/);
console.log('PASS: native retry/source ordering, shared PIN-change gate, installed sync/async key-read denial, non-destructive legacy isolation.');
console.log('NOT VERIFIED: Swift compilation, Apple Keychain, native bridge invocation or restart behavior on iPhone.');
