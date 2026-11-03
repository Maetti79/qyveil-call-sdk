import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, copyFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const ios = path.join(root, 'modules/qyveil-ratchet-probe/ios');
const read = name => readFileSync(path.join(ios, name), 'utf8');
const store = read('WalletSeedStore.swift');
const lab = read('IsolatedRatchetLab.swift');
const bridge = read('QyveilRatchetProbeModule.swift');
assert.ok(store.includes('"Qyveil.stellar-wallet.seeds.v1"'));
assert.ok(store.includes('kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly'));
assert.ok(store.includes('kSecAttrSynchronizable as String: false'));
assert.ok(store.includes('wrapMessageKey(pin: pin, key: root)'));
assert.ok(store.includes('PinMessageStore.open(original, pin: pin)'));
assert.ok(store.includes('authorization.consume(plan.intent, now: now())'));
assert.ok(store.includes('defer { authorization.invalidate() }'));
assert.ok(store.includes('payload.authorities.contains(fingerprint(credential))'));
assert.ok(store.includes('roots: roots, network: network'));
assert.ok(store.includes('SecRandomCopyBytes(kSecRandomDefault, 32'));
assert.equal((store.match(/SecItemDelete/g) ?? []).length, 1, 'only explicit compare-and-delete may remove a wallet');
const remove = store.slice(store.indexOf('    func remove(', store.indexOf('final class KeychainWalletRecordStorage')),
  store.indexOf('final class WalletSeedStore'));
assert.ok(remove.includes('try load(network) == previous'));
assert.ok(remove.includes('Self.mutex.lock(); defer { Self.mutex.unlock() }'));
assert.equal((store.match(/storage\.remove\(/g) ?? []).length, 1, 'no automatic wallet-deletion fallback');
assert.ok(!store.includes('DeviceBindingSecret.'));
assert.ok(!store.includes('UserDefaults'));
assert.ok(!store.includes('URLSession'));
assert.ok(store.includes('func prepareSigning(_ transaction: WalletTransaction'));
assert.ok(store.includes('authorization.consume(plan.intent, now: now())'));
assert.ok(store.includes('WalletPublicAddress.encode(Array(opened.payload.publicKey)) == transaction.source'));
assert.ok(!bridge.includes('Function("walletCreate'));
assert.ok(!bridge.includes('Function("walletSeed'));
assert.ok(!bridge.includes('Function("walletRestore'));
const unlock = lab.slice(lab.indexOf('func unlockKeys('), lab.indexOf('func finishPanic('));
assert.ok(unlock.includes('guard !usedPanicPIN, try !PanicPIN.isPending()'));
assert.ok(unlock.includes('walletChanges = try walletStore.preparePINChange('));
assert.ok(unlock.indexOf('preparePINChange(') < unlock.indexOf('DispatchQueue.main.async'));
assert.ok(unlock.indexOf('guard self.keyEpoch == generation, self.active()') < unlock.indexOf('commitPINChange('));
assert.ok(unlock.indexOf('commitPINChange(') < unlock.indexOf('PinMessageStore.replace('));
assert.ok(unlock.indexOf('PinMessageStore.replace(') < unlock.indexOf('finalizePINChange('));
assert.ok(unlock.includes('let walletCredentialCurrent = (try? PinMessageStore.load()) == (replacement ?? record)'));
assert.ok(unlock.includes('if walletPINReady && walletCredentialCurrent { self.walletAuthorization.unlock'));
assert.ok(unlock.includes('else { self.walletAuthorization.lock() }'));
assert.ok(!lab.slice(lab.indexOf('func erase()')).includes('WalletSeedStore'));
assert.ok(store.includes('recoveryPhrase: opened.payload.recoveryPhrase'));
assert.ok(store.includes('func prepareCreation(') && store.includes('func commitCreation('));
assert.ok(store.includes('func prepareDisclosure(') && store.includes('func commitDisclosure('));
assert.ok(store.includes('func prepareRestoration(') && store.includes('func commitRestoration('));
assert.ok(store.includes('HKDF<SHA256>.deriveKey'));
assert.ok(store.includes('old.seed == material.seed, old.publicKey == publicKey'));
assert.ok(store.includes('try storage.load(plan.network) == plan.previous'));
assert.ok(store.includes('authenticating: recoveryAAD(network)'));
assert.ok(store.includes('r.v == 1 && r.recoveryBox == nil'));
const view = store.slice(store.indexOf('func publicViewAtLogin('), store.indexOf('struct Deletion'));
assert.ok(view.includes('PinMessageStore.open(original, pin: pin)'));
assert.ok(view.includes('Self.open(raw, network: network, pin: pin, credential: original)'));
assert.ok(view.includes('defer { opened.wipe() }'));
assert.doesNotMatch(view, /storage\.(insert|replace|remove)\(/, 'login public view cannot mutate wallet storage');
const deletion = store.slice(store.indexOf('func commitDeletion('), store.indexOf('func publicKey('));
assert.ok(deletion.includes('authorization.normalSession'));
assert.ok(deletion.includes('authorization.consume(plan.intent, now: now())'));
assert.ok(deletion.includes('try credential() == plan.original'));
assert.ok(deletion.includes('try storage.load(plan.network) == plan.snapshot'));
assert.ok(deletion.includes('try storage.remove(plan.network, previous: plan.snapshot)'));
console.log('PASS wallet-store source contracts: independent Keychain service, native PIN/intent guards, opaque create/disclosure plans, no raw-secret/signing bridge, recovery preserved across PIN changes and wallet-before-message commit ordering.');

if (process.platform !== 'darwin') {
  if (process.argv.includes('--require-apple')) {
    throw new Error('Apple host required: CryptoKit wallet-store tests have NOT run.');
  }
  console.log('NOT RUN: Apple CryptoKit wallet-store runtime suite; requires macOS. Source checks are not native compilation or device evidence.');
} else {
  const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-wallet-store-'));
  try {
    await copyFile(path.join(root, 'scripts/fixtures/WalletSeedStoreTests.swift'), path.join(dir, 'main.swift'));
    const binary = path.join(dir, 'wallet-store-tests');
    const compile = spawnSync('xcrun', ['swiftc',
      path.join(ios, 'WalletAuthorization.swift'), path.join(ios, 'WalletRecovery.swift'), path.join(ios, 'WalletSeedStore.swift'),
      path.join(ios, 'WalletOnboardingPolicy.swift'), path.join(ios, 'WalletTransaction.swift'),
      path.join(ios, 'WalletPaymentRequest.swift'), path.join(ios, 'WalletChatOffer.swift'),
      path.join(dir, 'main.swift'), '-o', binary], { encoding: 'utf8', timeout: 120000 });
    assert.equal(compile.status, 0, `Apple wallet-store compilation failed:\n${compile.stderr}`);
    const run = spawnSync(binary, [path.join(ios, 'Resources/bip39-english.txt')], { encoding: 'utf8', timeout: 120000 });
    assert.equal(run.status, 0, `Apple wallet-store runtime failed:\n${run.stdout}\n${run.stderr}`);
    console.log(run.stdout.trim());
  } finally { await rm(dir, { recursive: true, force: true }); }
}
