// Catalog exceptions for owned local modules, not native compatibility waivers.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = file => JSON.parse(readFileSync(resolve(root, file), 'utf8'));
const pkg = read('package.json');
const check = pkg.expo.doctor.reactNativeDirectoryCheck;
const local = ['cryptlink-guard', 'qyveil-call-candidate', 'qyveil-ratchet-probe'];
assert.deepEqual(check.exclude, local, 'Only the reviewed in-house module names may be excluded');
assert.notEqual(check.enabled, false, 'Directory compatibility checks must remain enabled');
assert.notEqual(check.listUnknownPackages, false, 'New unknown dependencies must remain visible');
assert.equal(pkg.expo.autolinking.nativeModulesDir, './modules');
for (const name of local) {
  const config = read(`modules/${name}/expo-module.config.json`);
  assert.ok(config.apple?.modules?.length, `${name} must register real Apple modules`);
  assert.ok(existsSync(resolve(root, 'modules', name, 'ios')), `${name} must have Apple source`);
}
assert.ok(pkg.dependencies['react-native-webrtc'], 'WebRTC dependency must remain explicit');
assert.ok(!check.exclude.includes('react-native-webrtc'), 'Do not waive unverified WebRTC compatibility');
assert.notEqual(read('app.json').expo.newArchEnabled, false, 'Do not disable the architecture to silence Doctor');
console.log('PASS: only owned local modules bypass public catalog lookup; WebRTC, future unknown packages and native build checks remain visible.');
