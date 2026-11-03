import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const text = path => readFile(new URL(path, root), 'utf8');
const native = name => text(`modules/qyveil-ratchet-probe/ios/${name}.swift`);
const [app, config, peer, worker, wire, network, credentials, pod, ui, web] = await Promise.all([
  text('app.json').then(JSON.parse),
  text('modules/qyveil-ratchet-probe/expo-module.config.json').then(JSON.parse),
  native('TransportPeer'), native('QyveilBackgroundTransport'), native('TransportWire'),
  native('TransportNetwork'), native('QyveilTransportCredentialsModule'),
  text('modules/qyveil-ratchet-probe/ios/QyveilRatchetProbe.podspec'),
  text('components/BackgroundTransportSettings.tsx'), text('lib/transport/background.web.ts'),
]);
assert.equal(app.expo.ios.bundleIdentifier, 'app.cryptlink.com');
assert.deepEqual(app.expo.ios.infoPlist.UIBackgroundModes, ['remote-notification', 'voip', 'fetch']);
assert.deepEqual(app.expo.ios.infoPlist.BGTaskSchedulerPermittedIdentifiers, ['app.cryptlink.com.scheduled']);
assert.equal(app.expo.ios.entitlements['aps-environment'], 'production');
assert.equal(app.expo.ios.infoPlist.QyveilAPNsEnvironment, 'production');
assert(config.apple.appDelegateSubscribers.includes('QyveilTransportAppDelegate'));
assert(config.apple.modules.includes('QyveilBackgroundTransportModule'));
assert.match(pod, /s\.dependency 'JitsiWebRTC', '~> 155\.0\.0'/);
for (const event of ['didRegisterForRemoteNotificationsWithDeviceToken', 'didFailToRegisterForRemoteNotificationsWithError', 'didReceiveRemoteNotification', 'applicationDidBecomeActive']) {
  assert(worker.includes(event));
}
assert.match(worker, /min\(22\.0/);
assert.match(worker, /backgroundTimeRemaining/);
assert.match(worker, /systemUptime/);
assert.match(worker, /self\.window == token/);
assert.match(worker, /TransportReceiveSelection\.indices\(hint: hint/);
assert.match(worker, /withTaskGroup\(of: \(String, \[NativeTransportSession\]\)\.self\)/);
assert.match(worker, /beginBackgroundTask/);
assert.match(worker, /endBackgroundTask/);
assert(worker.indexOf('completions.removeAll()') < worker.indexOf('callbacks.forEach'));
assert.match(worker, /registration == nil/);
assert.match(worker, /while registrationDirty/);
assert.match(worker, /current\.token == settings\.token/);
assert.match(worker, /settings\.enabled = enabled/);
assert(worker.indexOf('settings.enabled = enabled') < worker.indexOf('if enabled { UIApplication.shared.registerForRemoteNotifications() }'));
assert.match(worker, /platform": "disabled"/);
assert.match(worker, /"platform": "apns", "environment": environment, "token": token/);
assert.match(worker, /request\("\/devices\/revoke"\)/);
assert.match(worker, /registered": settings\.enabled && settings\.token != nil && settings\.syncedToken == settings\.token/);
assert.match(credentials, /kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly/);
assert.match(credentials, /"background-state"/);
assert.match(credentials, /NativeBackgroundTransport\.shared\.invalidate\(\)/);
assert.match(peer, /contact\.guard/);
assert.match(peer, /NativeTransportState\.load/);
assert(peer.indexOf('CiphertextInbox.shared.enqueue(raw, token: contact.guard)') < peer.indexOf('dc.sendData(RTCDataBuffer(data: ack'));
assert(peer.indexOf('try active()', peer.indexOf('CiphertextInbox.shared.enqueue')) < peer.indexOf('dc.sendData(RTCDataBuffer(data: ack'));
assert.match(peer, /remoteChallenge/);
assert.match(peer, /frame\["session"\] as\? String == transfer\.id/);
assert.match(peer, /TransportWire\.hash\(Data\(raw\.utf8\)\) == id/);
assert.match(peer, /fingerprints/);
assert.match(peer, /seen\.count < 256/);
assert.match(peer, /candidates\.count < 32/);
assert.match(wire, /transportControl/);
assert.match(wire, /"qyveil-transport-v1", connection, epoch, transcript/);
assert.match(network, /completionHandler\(nil\)/);
assert.match(network, /bytes\.count < 65536/);
assert.match(network, /maximumMessageSize = 16384/);
for (const source of [peer, worker, wire, network]) {
  assert.doesNotMatch(source, /import React|RCTBridge|PinMessageStore|NativeVaultOwner|operation.*Read|PushKit|PKPushRegistry/);
  assert.doesNotMatch(source, /APNS_PRIVATE_KEY|APNS_TEAM_ID|APNS_KEY_ID/);
}
assert.match(ui, /background-transport-toggle/);
assert.match(ui, /force-quit/);
assert.match(worker, /import UserNotifications/);
assert.match(worker, /requestAuthorization\(options: \[\.alert, \.sound\]\)/);
assert.match(worker, /notificationFeatures": true/);
assert.match(worker, /apnsRegistered/);
assert.match(worker, /serverRegistered/);
assert.match(worker, /mine == generation else/);
assert.match(worker, /"\/devices\/push-test"/);
assert.match(worker, /providerAccepted/);
assert.match(worker, /deliveryConfirmed/);
assert.match(worker, /willPresent notification: UNNotification/);
assert.match(worker, /didReceive response: UNNotificationResponse/);
assert.match(pod, /s\.resources = 'Resources\/\*\*\/\*\.strings'/);
for (const locale of ['de', 'en']) {
  const strings = await text(`modules/qyveil-ratchet-probe/ios/Resources/${locale}.lproj/Localizable.strings`);
  for (const key of ['QYVEIL_NEW_ENCRYPTED_MESSAGE', 'QYVEIL_PUSH_LOCAL_TEST', 'QYVEIL_PUSH_REMOTE_TEST']) assert(strings.includes(key));
}
assert.match(web, /return null/);
console.log('PASS: native background source/config wiring, bounded runtime, guarded commit-before-receipt, separate credentials, serialized APNs rotation/opt-out, reset cancellation and honest UI. Static checks ONLY: no Swift typecheck/link/device/scheduler evidence.');
