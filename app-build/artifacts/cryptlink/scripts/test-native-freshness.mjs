// Source/packaging contract checks, NOT Apple Keychain/device qualification.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const root = new URL('../', import.meta.url);
const owner = await readFile(new URL('crypto/olm-qualification/apple/NativeVaultOwner.swift', root), 'utf8');
const packaged = await readFile(new URL('modules/qyveil-ratchet-probe/ios/NativeVaultOwner.swift', root), 'utf8');
const bindings = await readFile(new URL('modules/qyveil-ratchet-probe/ios/qyveil_olm_qualification.swift', root), 'utf8');
const module = await readFile(new URL('modules/qyveil-ratchet-probe/ios/QyveilRatchetProbeModule.swift', root), 'utf8');
const dispatcher = await readFile(new URL('modules/qyveil-ratchet-probe/ios/IsolatedRatchetLab.swift', root), 'utf8');
assert.equal(owner, packaged, 'Packaged adapter must match its canonical source');
for (const name of ['pqCheckpoint', 'pqVerifyFreshness', 'pqMessagingAttested']) {
  assert.ok(bindings.includes(`func ${name}(`), `Missing generated Swift ABI: ${name}`);
}
assert.ok(owner.includes('kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly'));
assert.ok(owner.includes('kSecAttrSynchronizable as String: false'));
const transaction = owner.slice(owner.indexOf('func pqMessaging('), owner.indexOf('private func reconcileWitness'));
assert.ok(transaction.indexOf('pending: true') < transaction.indexOf('vault.pqMessagingAttested'));
assert.ok(transaction.includes('value["previous"] == current'));
assert.ok(transaction.indexOf('vault.pqMessagingAttested') < transaction.indexOf('pqVerifyFreshness(witness: committed, pending: false)'));
assert.ok(transaction.indexOf('pqVerifyFreshness(witness: committed, pending: false)') < transaction.indexOf('saveWitness(Witness(current: committed, pending: false))'));
assert.ok(transaction.indexOf('saveWitness(Witness(current: committed, pending: false))') < transaction.indexOf('return result'));
assert.ok(transaction.includes('Self.openLock.lock()'));
assert.ok(owner.includes('pqVerifyFreshness(witness: record.current, pending: record.pending)'));
assert.ok(dispatcher.includes('NativeVaultOwner.eraseFreshness(service: service)'));
assert.match(module, /Function\("ratchetVersion"\)\s*\{\s*3\s*\}/);
assert.doesNotMatch(module, /Function\("(?:pqCheckpoint|pqVerifyFreshness|pqMessagingAttested|eraseFreshness)"\)/,
  'JS must not obtain or rewrite the device freshness witness');
console.log('PASS: canonical native freshness adapter, generated ABI, write-ahead/finalization order, device-only Keychain policy, deliberate erase and bridge capability gate. Not a signed-device test.');
