import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const root = new URL('../', import.meta.url);
const read = file => readFile(new URL(file, root), 'utf8');
const app = JSON.parse(await read('app.json')).expo;
const config = JSON.parse(await read('modules/qyveil-ratchet-probe/expo-module.config.json'));
assert.ok(config.apple.modules.includes('QyveilNearbyModule'));
assert.deepEqual(app.ios.infoPlist.NSBonjourServices, ['_qyveil-msg._tcp', '_qyveil-pair._tcp']);
assert.ok(app.ios.infoPlist.NSLocalNetworkUsageDescription);
const swift = await read('modules/qyveil-ratchet-probe/ios/QyveilNearbyModule.swift');
assert.match(swift, /AsyncFunction\("startPairing"\)/);
assert.match(swift, /pairing \? "qyveil-pair" : "qyveil-msg"/);
assert.match(swift, /"kind": self\.pairing \? "pairing" : "packet"/);
for (const token of [
  'encryptionPreference: .required', 'didEnterBackgroundNotification', 'data.count <= 32768',
  'text.utf8.count <= 32768', 'self.session === session', 'self.remote == peerID',
  'self.receiving, !self.consumed', 'self.remote == nil', 'peers.count < 12',
  'value["domain"] as? String == "qyveil-messages-mls3"', 'value["role"] == nil',
  'data == self.receipt', 'self.pending?.resolve(nil)', 'pending?.reject',
  '180', '30', 'progress.cancel()', 'stream.close()',
]) assert.ok(swift.includes(token), `Missing transport bound/lifecycle guard: ${token}`);
assert.doesNotMatch(swift, /URLSession|UserDefaults|print\(|NSLog|UIDevice\.current\.name/);
assert.match(await read('modules/qyveil-ratchet-probe/ios/QyveilRatchetProbe.podspec'), /MultipeerConnectivity/);
const ui = await read('components/pairing/kit.tsx');
assert.ok(ui.includes('<QrOnly value={link}') && ui.includes('testID={`${testID}-qr`} message'));
assert.ok(ui.includes('new PairingCollector(true)'));
assert.ok(ui.includes('<NearbyTransfer link={link}'));
assert.match(ui, /<NearbyTransfer[^>]*disabled=\{disabled\}/);
const modal = await read('components/NearbyTransfer.tsx');
assert.ok(modal.includes("Platform.OS !== 'ios'"));
assert.ok(modal.includes('onReceive?.(event.packet)'));
assert.ok(modal.includes("pairing ? 'pairing' : 'packet'"));
assert.doesNotMatch(modal, /Nachrichtenlink übernehmen|Use received message link/);
assert.ok(modal.includes('epoch.current === current'));
assert.doesNotMatch(modal, /labRequest|ratchetRequest|\bdecrypt\s*\(|operation: ['"]Read/);
console.log('PASS: nearby module registration, permissions and source-level bounds/lifecycle/UI wiring. Not an iOS compile or device-network test.');
