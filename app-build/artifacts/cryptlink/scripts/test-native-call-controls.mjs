// Source-level guard only. The actual AVAudioSession and camera callbacks
// still require a signed iPhone build and two-device test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const bridge = readFileSync(resolve(root, 'modules/qyveil-call-candidate/ios/native/QyveilLiveCallNative.mm'), 'utf8');
const vendor = readFileSync(resolve(root, 'modules/qyveil-call-candidate/ios/Vendor/LiveKitWebRTC.xcframework/ios-arm64/LiveKitWebRTC.framework/Headers/RTCAudioSession.h'), 'utf8');
const camera = readFileSync(resolve(root, 'modules/qyveil-call-candidate/ios/Vendor/LiveKitWebRTC.xcframework/ios-arm64/LiveKitWebRTC.framework/Headers/RTCCameraVideoCapturer.h'), 'utf8');
const factory = readFileSync(resolve(root, 'modules/qyveil-call-candidate/ios/Vendor/LiveKitWebRTC.xcframework/ios-arm64/LiveKitWebRTC.framework/Headers/RTCPeerConnectionFactory.h'), 'utf8');
const device = readFileSync(resolve(root, 'modules/qyveil-call-candidate/ios/Vendor/LiveKitWebRTC.xcframework/ios-arm64/LiveKitWebRTC.framework/Headers/RTCAudioDeviceModule.h'), 'utf8');

for (const api of ['useManualAudio', 'isAudioEnabled', 'lockForConfiguration',
  'unlockForConfiguration', 'overrideOutputAudioPort:']) {
  assert.ok(vendor.includes(api), `Pinned call SDK lacks ${api}`);
}
assert.ok(camera.includes('stopCaptureWithCompletionHandler:'), 'Pinned SDK needs asynchronous capture stop');
assert.ok(bridge.includes('session.isAudioEnabled=!self.systemManaged || self.systemAudioActive;'),
  'The protected call must also wait for CallKit-owned audio activation');
assert.ok(bridge.includes('audioSession.isAudioEnabled=NO;'), 'Audio unit must stop on teardown');
assert.ok(bridge.includes('self.audioSessionActive=[session setActive:YES'), 'Track balanced WebRTC audio activation');
assert.ok(bridge.includes('if (self.audioSessionActive)'), 'Only deactivate audio owned by this call');
assert.equal(bridge.includes('[[AVAudioSession sharedInstance] overrideOutputAudioPort:'), false);
assert.equal(bridge.includes('[[AVAudioSession sharedInstance] setActive:'), false);
assert.ok((bridge.match(/\[session lockForConfiguration\]/g) ?? []).length >= 2);
assert.ok((bridge.match(/\[session unlockForConfiguration\]/g) ?? []).length >= 2);
assert.ok(bridge.includes('self.cameraBusy=YES;') && bridge.includes('if (!self.capturer || self.cameraBusy) return;'));
assert.ok(bridge.includes('[capturer stopCaptureWithCompletionHandler:'));
assert.ok(bridge.indexOf('[self reconcileCamera];', bridge.indexOf('[capturer stopCaptureWithCompletionHandler:')) >
  bridge.indexOf('self.cameraCapturing=NO;', bridge.indexOf('[capturer stopCaptureWithCompletionHandler:')));
assert.ok(bridge.includes('generation!=self.generation || capturer!=self.capturer'));
assert.equal(bridge.includes('self.capturer.captureSession.inputs'), false);
assert.ok(bridge.includes('AVAudioSessionCategoryOptionDefaultToSpeaker'), 'Route policy must survive ADM startup');
assert.ok(bridge.includes('[LKRTCAudioSessionConfiguration setWebRTCConfiguration:audioConfiguration]'));
assert.ok(bridge.includes('self.remoteAudio.isEnabled=YES;'), 'Enable the protected remote audio track on activation');
assert.ok(bridge.includes('self.remoteAudio.source.volume=1.0;'));
assert.ok(factory.includes('initWithAudioDeviceModuleType:') && factory.includes('audioDeviceModule;'));
for (const api of ['RTCAudioDeviceModuleTypePlatformDefault', 'initPlayout', 'startPlayout', 'isPlayoutInitialized', 'playing', 'recording']) {
  assert.ok(device.includes(api), `Pinned call SDK lacks ${api}`);
}
assert.ok(bridge.includes('initWithAudioDeviceModuleType:LKRTCAudioDeviceModuleTypePlatformDefault'),
  'Expose the actual platform ADM, not a second unrelated audio device');
const ensure = bridge.slice(bridge.indexOf('- (BOOL)ensureAudioPlayout {'), bridge.indexOf('- (void)prepare:'));
assert.ok(ensure.includes('if (!self.activated || !self.installed || (self.systemManaged && !self.systemAudioActive)) return NO;'),
  'Playout needs protected activation and, for a system call, CallKit audio ownership');
assert.ok(ensure.includes('!device.isPlayoutInitialized && [device initPlayout]!=0'));
assert.ok(ensure.includes('!device.playing && [device startPlayout]!=0'));
assert.ok(ensure.includes('return device.playing;'));
assert.equal(ensure.includes('[session lockForConfiguration]'), false, 'Avoid session lock / ADM worker deadlock');
const activation = bridge.slice(bridge.indexOf('if ([action isEqual:@"activate"])'),
  bridge.indexOf('if ([action isEqual:@"audio-diagnostics"])'));
assert.ok(activation.indexOf('[self ensureAudioPlayout]') >
  activation.indexOf('session.isAudioEnabled=!self.systemManaged || self.systemAudioActive;'));
assert.ok(activation.includes('configured && !self.systemManaged'), 'Do not compete with CallKit for activation');
assert.ok(activation.includes('(!self.systemManaged || self.systemAudioActive) && ![self ensureAudioPlayout]'),
  'Wait for CallKit audio activation instead of declaring premature playout failure');
assert.ok(activation.includes('[self fail]; done(nil,@"audio-playout-failed"); return;'));
const diagnostic = bridge.slice(bridge.indexOf('if ([action isEqual:@"audio-diagnostics"])'),
  bridge.indexOf('if ([action isEqual:@"speaker"])'));
assert.ok(diagnostic.includes('generation!=self.generation'), 'Reject retired diagnostic callbacks');
assert.ok(diagnostic.includes('@"packetsSent"') && diagnostic.includes('@"packetsReceived"'));
assert.ok(diagnostic.includes('@"playing":@(self.factory.audioDeviceModule.playing)'));
assert.equal(diagnostic.includes('done(report'), false, 'Never return full WebRTC reports');
console.log('Native call control source/SDK guards passed; real iPhone audio and camera tests remain required.');
