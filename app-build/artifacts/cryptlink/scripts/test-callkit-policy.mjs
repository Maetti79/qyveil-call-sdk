// Source/SDK contract guards, not an Apple SDK build or a device test.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const root = new URL('../', import.meta.url);
const source = path => readFile(new URL(path, root), 'utf8');
const [system, module, media, header, controller, pod] = await Promise.all([
  source('modules/qyveil-call-candidate/ios/QyveilSystemCalls.swift'),
  source('modules/qyveil-call-candidate/ios/QyveilCallCandidateModule.swift'),
  source('modules/qyveil-call-candidate/ios/native/QyveilLiveCallNative.mm'),
  source('modules/qyveil-call-candidate/ios/native/QyveilLiveCallNative.h'),
  source('lib/live-calls/controller.ts'),
  source('modules/qyveil-call-candidate/ios/QyveilCallCandidate.podspec'),
]);
assert.ok(pod.includes("'AVFoundation', 'CallKit', 'PushKit'"));
assert.ok(pod.includes("s.source_files = '*.swift', 'native/*.{h,mm}'"));
assert.ok(header.includes('QyveilLiveCallSystemAudio(NSString *callID, BOOL active)'));
for (const action of ['CXStartCallAction', 'CXAnswerCallAction', 'CXEndCallAction', 'CXSetMutedCallAction']) {
  assert.ok(system.includes(`perform action: ${action}`), `${action} has a native delegate handler`);
}
assert.ok(system.includes('configuration.includesCallsInRecents = false'));
assert.ok(system.includes('configuration.maximumCallsPerCallGroup = 1'));
assert.ok(system.includes('CXHandle(type: .generic, value: "Qyveil")'));
assert.equal(/SecItemCopyMatching|SecItemAdd|CallExport/.test(system), false,
  'No background access to vault/MLS keys');
assert.ok(system.includes('callID == id, uuid != nil, answered, authorized, foregroundAllowed'));
assert.ok(system.includes('value.utf8.count == 32'));
assert.ok(system.includes('until.isFinite'));
assert.ok(system.includes('self.mode = mode; self.until = until'),
  'Store the validated mode on the coordinator, not its shadowing local constant');
assert.ok(system.includes('self?.callID == id'), 'Expiry cannot retire a replacement call');
assert.ok(system.includes('uuid == action.callUUID && callID != nil'));
assert.ok(system.includes('pending.removeValue(forKey: action.uuid)'));
assert.ok(system.includes('let callbacks = Array(pending.values); pending.removeAll()'));
assert.ok(system.includes('UIApplication.didEnterBackgroundNotification'));
assert.ok(system.includes('UIApplication.protectedDataWillBecomeUnavailableNotification'));
assert.ok(system.includes('UIScreen.capturedDidChangeNotification'));
assert.ok(system.includes('timedOutPerforming action: CXAction'));
assert.ok(system.includes('QyveilLiveCallCommand(["action": "stop", "callId": id])'));
assert.ok(system.includes('QyveilLiveCallSystemAudio(id, true)'));
assert.ok(system.includes('QyveilLiveCallSystemAudio(id, false)'));
assert.ok(module.includes('media.removeValue(forKey: "systemManaged")'));
assert.ok(module.includes('media.removeValue(forKey: "systemAudioActive")'));
assert.ok(module.includes('guard configuration["systemManaged"] as? Bool == true'));
assert.ok(module.includes('"backgroundIncoming": true, "pinFreeEstablishment": false'));
assert.ok(media.includes('configured && !self.systemManaged'));
assert.ok(media.includes('!owner.systemManaged || ![owner.callID isEqual:callID]'));
assert.ok(media.includes('active && owner.activated && owner.installed'));
assert.ok(media.includes('[session audioSessionDidActivate:AVAudioSession.sharedInstance]'));
assert.ok(media.includes('[session audioSessionDidDeactivate:AVAudioSession.sharedInstance]'));
assert.ok(media.includes('LKRTCCryptorAlgorithmAesGcm'));
assert.ok(media.includes('discardFrameWhenCryptorNotReady:YES'));
assert.ok(controller.includes("native.systemCallVersion() !== 1 || !native.systemCallCommand"));
assert.ok(controller.includes("await system(c, 'start'); current(c)"));
assert.ok(controller.includes("await system(c, 'incoming'); current(c)"));
assert.ok(controller.includes("if (!fromSystem) { await system(c, 'answer'); current(c); }"));
assert.ok(controller.includes("event.callId !== c.id || !awake"));
assert.ok(controller.includes("operation: 'CallExport'"));
const [voip, rings, config, spec] = await Promise.all([
  source('modules/qyveil-call-candidate/ios/QyveilVoIP.swift'),
  source('modules/qyveil-ratchet-probe/ios/NativeCallRings.swift'),
  source('app.json'),
  readFile(new URL('../../../lib/api-spec/openapi.yaml',import.meta.url),'utf8'),
]);
assert.ok(voip.includes('PKPushRegistryDelegate'));
assert.ok(voip.includes('QyveilSystemCalls.shared.receiveRing(value, completion: completion)'));
assert.ok(system.includes('provider.reportNewIncomingCall(with: requested, update: update)'));
assert.ok(system.indexOf('provider.reportNewIncomingCall(with: requested, update: update)') <
  system.indexOf('Notification.Name("QyveilCallRingValidate")'), 'Report first, validate asynchronously');
const answerDelegate = system.slice(
  system.indexOf('func provider(_ provider: CXProvider, perform action: CXAnswerCallAction)'),
  system.indexOf('func provider(_ provider: CXProvider, perform action: CXEndCallAction)'));
assert.ok(answerDelegate.includes('until > Date().timeIntervalSince1970 * 1000'),
  'Expired calls must not be accepted');
assert.ok(answerDelegate.includes('pushRing || foregroundAllowed'),
  'Only an existing native ring can be answered while locked');
assert.ok(answerDelegate.indexOf('answered = true') < answerDelegate.indexOf('fulfill(action)'));
assert.ok(answerDelegate.indexOf('fulfill(action)') < answerDelegate.indexOf('emit("system-answer"'),
  'Acknowledge the system answer before asynchronous JS/PIN handoff');
assert.equal(/\banswerAction\b/.test(system),false,
  'Never hold a CallKit answer action across PIN entry or network setup');
assert.equal(/authorized\s*=\s*true|connected\s*=\s*true|expiry\?\.invalidate|QyveilLiveCallCommand/.test(answerDelegate),false,
  'Answer acceptance must not authorize/start media or remove expiry');
assert.ok(answerDelegate.includes('if !foregroundAllowed'));
assert.ok(answerDelegate.includes('UNNotificationRequest'), 'Locked answer retains the open-app/PIN handoff');
assert.ok(system.includes('transportSession == value["session"] as? String'));
assert.ok(system.includes('remember(id, expires: expires)'));
assert.ok(system.includes('retired.count > 64'));
assert.ok(system.includes('retired-system-call'));
assert.ok(rings.includes('withName: "Qyveil end call"'), 'Declining retains bounded background execution');
assert.ok(rings.includes('withTimeInterval: 8, repeats: false'));
assert.ok(rings.includes('self.endToken == token, !Task.isCancelled'));
assert.ok(rings.includes('self.id == mine, !Task.isCancelled'));
assert.ok(rings.includes('ending?.cancel(); ending = nil; endNetwork?.stop()'));
assert.ok(voip.includes('publishToken(allows("audio") || allows("video") ? pushCredentials.token : nil)'));
assert.ok(rings.includes('NativeTransportNetwork(c)'));
assert.ok(rings.includes('route?.guard == c.guard'));
assert.equal(/\bCallExport\b|SecItemAdd|labRequest/.test(rings.replace(/\/\/[^\n]*/g,'')),false);
assert.deepEqual(JSON.parse(config).expo.ios.infoPlist.UIBackgroundModes,['remote-notification','voip']);
assert.ok(spec.includes('/transport/v1/calls:'));
console.log('PASS CallKit native source/bridge policy guards; Apple SDK compilation and signed device tests remain required.');
