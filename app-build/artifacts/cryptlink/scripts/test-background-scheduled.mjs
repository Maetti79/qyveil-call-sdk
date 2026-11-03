import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
const read = name => readFile(new URL(`../${name}`, import.meta.url), 'utf8');
const native = await read('modules/qyveil-ratchet-probe/ios/QyveilScheduledSender.swift');
const peer = await read('modules/qyveil-ratchet-probe/ios/TransportPeer.swift');
const service = await read('lib/transport/service.ts');
const lifecycle = await read('components/BackgroundAccessLifecycle.tsx');
const config = JSON.parse(await read('app.json'));
assert.ok(config.expo.ios.infoPlist.UIBackgroundModes.includes('fetch'));
assert.ok(config.expo.ios.infoPlist.BGTaskSchedulerPermittedIdentifiers.includes('app.cryptlink.com.scheduled'));
for (const token of ['ContinuousClock.now.advanced(by: .seconds(6 * 60 * 60))',
  'ContinuousClock().sleep(until: deadline)', 'private var authorizedUntil: ContinuousClock.Instant?',
  'BGAppRefreshTaskRequest', 'current.guard == row.guardToken', '["waiting", "released"].contains(phase)',
  'self.generation == mine', 'self.authorized', '$0.notBefore <= Date().timeIntervalSince1970 * 1000',
  'row.phase = "released"; try self.write(row)', 'row.phase = "stored"', '.isExcludedFromBackup = true',
  '.completeFileProtectionUntilFirstUserAuthentication', 'guard row.phase == "waiting" || row.phase == "cancelled"'])
  assert.ok(native.includes(token), `native boundary missing: ${token}`);
assert.ok(native.indexOf('row.phase = "released"; try self.write(row)') < native.indexOf('api.request("/transfers"'),
  'durable release precedes network dispatch');
assert.ok(peer.includes('frame["id"] as? String == outgoingID'), 'only exact ciphertext receipt acknowledges send');
assert.ok(peer.includes('"kind": "packet", "id": id, "packet": packet'));
assert.ok(lifecycle.includes('unlocked && (!granted.current || !wasUnlocked.current)'));
assert.ok(service.includes('await cancelBackgroundScheduled(id, message)'));
assert.ok(service.includes('await reconcileBackgroundSchedules(state)'));
assert.ok(service.includes('const wire = await imageTransferPacket'), 'never omit media bytes and acknowledge an incomplete attachment');
assert.ok(native.includes('if UIApplication.shared.applicationState == .active { foreground() }'),
  'status must synchronously stop native work before foreground reconciliation');
assert.ok(native.includes('if activeEntry == "\\(connection):\\(message)" { stop() }'),
  'forget must stop the matching in-flight sender, not just remove its file');
assert.match(native, /guard self.authorized, self.generation == mine, !Task.isCancelled,\s+\(try\? self.contact\(row\)\) != nil/,
  'late transfer response cannot reopen a revoked/foreground session');
assert.match(native, /p.didStoreOutgoing = \{\s+guard self.authorized, self.generation == mine,/,
  'late receipts must not resurrect forgotten rows or survive foreground handover');
assert.match(native, /live: \{[\s\S]*?self.generation == mine[\s\S]*?\(try\? self.contact\(row\)\) != nil/,
  'each peer operation must recheck schedule, guard and current generation');
assert.ok(native.includes('private var authorizedUntil: ContinuousClock.Instant?\n'),
  'relaunch starts without an authorization deadline');

// Execute the real JS bridge: unsupported media never crosses the native
// boundary; supported retries preserve every ciphertext byte.
const staged = [];
globalThis.__scheduledBridge = {
  module: { scheduledSenderVersion: () => 1, scheduledStage: async (...args) => { staged.push(args); } },
};
const bundled = await build({
  entryPoints: [new URL('../lib/transport/background-scheduled.ts', import.meta.url).pathname],
  bundle: true, write: false, platform: 'node', format: 'esm',
  plugins: [{ name: 'scheduled-bridge', setup(b) {
    const mocks = {
      'react-native': `export const Platform={OS:'ios'};`,
      expo: 'export const requireOptionalNativeModule=()=>globalThis.__scheduledBridge.module;',
    };
    b.onResolve({ filter: /^(expo|react-native)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
    b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: mocks[args.path] }));
  } }],
});
try {
  const bridge = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
  const connection = 'a'.repeat(32), message = 'b'.repeat(32), guard = 'c'.repeat(64), at = 1_800_000_060_000;
  const packet = JSON.stringify({ connection, domain: 'qyveil-messages-mls3', version: 3, suite: 0x52, body: 'AQ_2-3' });
  for (const kind of ['image', 'file', 'voice']) {
    const wrapped = JSON.stringify({ kind: `qyveil-${kind}-v1`, connection, packet, digest: 'd'.repeat(64), image: 'attachment' });
    assert.equal(await bridge.stageBackgroundScheduled(connection, message, wrapped, at, guard), false,
      `${kind} must remain foreground-only with its attachment`);
  }
  assert.equal(await bridge.stageBackgroundScheduled(connection, message, 'x'.repeat(24577), at, guard), false);
  assert.equal(await bridge.stageBackgroundScheduled('d'.repeat(32), message, packet, at, guard), false);
  assert.equal(await bridge.stageBackgroundScheduled(connection, message,
    JSON.stringify({ ...JSON.parse(packet), image: 'attachment' }), at, guard), false,
    'additional wrapper fields cannot disguise an attachment as a plain MLS packet');
  assert.equal(staged.length, 0, 'unsupported packets do not reach native staging');
  assert.equal(await bridge.stageBackgroundScheduled(connection, message, packet, at, guard), true);
  assert.equal(await bridge.stageBackgroundScheduled(connection, message, packet, at, guard), true);
  assert.deepEqual(staged, [[connection, message, packet, at, guard], [connection, message, packet, at, guard]],
    'retries use identical ciphertext, timestamp and guard');
  globalThis.__scheduledBridge.module = null;
  assert.equal(await bridge.stageBackgroundScheduled(connection, message, packet, at, guard), false,
    'older builds retain foreground fallback');
} finally { delete globalThis.__scheduledBridge; }
for (const forbidden of ['unlockPinStorage', 'engineRequest', '"Read"', 'operation: "Send"', 'UserDefaults', 'kSecValueData'])
  assert.ok(!native.includes(forbidden), `native sender must not access PIN/vault or create fresh ciphertext: ${forbidden}`);
console.log('PASS: scheduled native wiring/source safety guards. This is not an Apple SDK build or iPhone background-execution test.');
