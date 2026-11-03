import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({ entryPoints: ['lib/background-access-policy.ts'], bundle: true, write: false, platform: 'node', format: 'esm' });
const { createBackgroundAccessPolicy } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
let profile = { profile: 'secure', ready: false, busy: false };
let profileChanged, stored = null, failSave = false;
const policy = createBackgroundAccessPolicy({
  load: async () => stored,
  save: async value => { if (failSave) throw Error('disk'); stored = value; },
  profile: () => profile,
  subscribeProfile: fn => { profileChanged = fn; return () => {}; },
});
let updates = 0;
policy.subscribe(() => updates++);
assert.equal(policy.snapshot().enabled, false);
await policy.load();
assert.equal(policy.snapshot().enabled, false, 'unknown profile fails closed');
profile = { profile: 'secure', ready: true, busy: false }; profileChanged();
assert.equal(policy.snapshot().enabled, true, 'default on in Secure');
await policy.setEnabled(false);
assert.equal(stored, 'false'); assert.equal(policy.snapshot().enabled, false);
await policy.setEnabled(true);
profile = { ...profile, profile: 'paranoid' }; profileChanged();
assert.equal(policy.snapshot().enabled, false, 'Paranoid overrides saved on immediately');
await assert.rejects(policy.setEnabled(true));
profile = { ...profile, profile: 'experimental' }; profileChanged();
assert.equal(policy.snapshot().enabled, true, 'default/previous choice preserved outside Paranoid');
profile = { ...profile, busy: true }; profileChanged();
assert.equal(policy.snapshot().enabled, false, 'profile transitions fail closed');
profile = { ...profile, busy: false }; profileChanged();
failSave = true;
await assert.rejects(policy.setEnabled(false));
assert.equal(policy.snapshot().enabled, false, 'failed write must not grant access');
assert.equal(policy.snapshot().error, true);
failSave = false;
await policy.setEnabled(false);
assert.equal(policy.snapshot().error, false);
const reload = createBackgroundAccessPolicy({ load: async () => stored, save: async () => {},
  profile: () => profile, subscribeProfile: () => () => {} });
await reload.load(); assert.equal(reload.snapshot().enabled, false, 'saved off survives reload');
const corrupt = createBackgroundAccessPolicy({ load: async () => 'yes', save: async () => {},
  profile: () => profile, subscribeProfile: () => () => {} });
await assert.rejects(corrupt.load()); assert.equal(corrupt.snapshot().enabled, false);
assert.ok(updates > 5, 'subscribed views refresh for setting and profile changes');
console.log('PASS: background preference defaults, persistence, profile override, fail-closed load/write and subscribers. No PIN storage or vault unlock.');
