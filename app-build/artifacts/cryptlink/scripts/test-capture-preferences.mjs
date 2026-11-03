import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const temp = await mkdtemp(path.join(tmpdir(), 'qyveil-capture-prefs-'));
const require = createRequire(import.meta.url);
const React = require('react');
const { create, act } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const h = { language: 'de', policy: null };
globalThis.__capturePrefs = h;
let tree;
try {
  const output = path.join(temp, 'policy.cjs');
  const mocks = {
    'react-native': `const React=require('react');export const View='View',Switch='Switch',Platform={OS:'ios'};
      export function Modal(p){return p.visible?React.createElement('Modal',p,p.children):null;}`,
    '@/components/ui': `export const AppText='Text',Card='Card',Notice='Notice',Action='Action';`,
    './ui': `export const AppText='Text',Card='Card',Notice='Notice',Action='Action';`,
    '@/hooks/useColors': `export const useColors=()=>({primary:'#6f3',secondary:'#333',card:'#111',border:'#333'});`,
    '@/providers/LanguageProvider': `export const useLanguage=()=>({language:h.language});`,
    '@/hooks/useScreenCaptureProtection': `const React=require('react');export function useCapturePreference(){
      return React.useSyncExternalStore(h.policy.subscribe,h.policy.snapshot,h.policy.snapshot);}`,
    '@/lib/capture-preferences': `export const capturePreferences={setEnabled:value=>h.policy.setEnabled(value)};`,
    '@/lib/security-profile': `export const useSecurityProfile=()=>({rules:{captureException:true}});`,
  };
  await build({
    stdin: { contents: `export * from './lib/capture-policy';export * from './components/CaptureProtectionSettings';`, resolveDir: root },
    outfile: output, bundle: true, platform: 'node', format: 'cjs',
    plugins: [{ name: 'capture-settings-fixtures', setup(b) {
      b.onResolve({ filter: /^react$/ }, () => ({ path: require.resolve('react'), external: true }));
      b.onResolve({ filter: /.*/ }, a => mocks[a.path] ? { path: a.path, namespace: 'mock' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'mock' }, a => ({ contents: 'const h=globalThis.__capturePrefs;' + mocks[a.path] }));
    } }],
  });
  const { createCapturePolicy, requireMessageCaptureProtection: guard, captureProtectionHint,
    captureProtectionRequired, CaptureProtectionSettings } = require(output);
  let stored = true;
  const events = [];
  const deps = {
    load: async () => ({ enabled: stored, configurable: true }),
    save: async enabled => { events.push(`save:${enabled}`); stored = enabled; },
    conceal: async () => { events.push('conceal'); },
    acquire: () => { events.push('prevent'); return { ready: Promise.resolve(), release: async () => { events.push('release'); } }; },
  };
  const p = createCapturePolicy(deps);
  assert.equal(p.snapshot().enabled, true);
  assert.equal(p.protectedReadsAllowed(), false, 'pending startup cannot open protected messages');
  await p.initialize(); await p.initialize();
  assert.deepEqual(events, ['prevent'], 'startup protection acquired only once');
  assert.equal(p.protectedReadsAllowed(), true);
  events.length = 0;
  const disabling = p.setEnabled(false);
  assert.equal(p.protectedReadsAllowed(), false, 'block reads immediately while changing policy');
  await assert.rejects(p.setEnabled(false), /unavailable/, 'concurrent transitions rejected');
  await disabling;
  assert.deepEqual(events, ['conceal', 'save:false', 'release']);
  assert.equal(p.snapshot().enabled, false);
  const reloaded = createCapturePolicy(deps);
  events.length = 0; await reloaded.initialize();
  assert.deepEqual(events, [], 'persisted opt-out does not acquire an Expo blocker');
  assert.equal(reloaded.protectedReadsAllowed(), false);
  events.length = 0; await p.setEnabled(true);
  assert.deepEqual(events, ['conceal', 'prevent', 'save:true']);
  assert.equal(p.protectedReadsAllowed(), true);

  for (const medium of ['text', 'image', 'voice', 'file', 'location']) {
    for (const [once, password] of [[false, false], [true, false], [false, true], [true, true]]) {
      let reads = 0, inspections = 0;
      const read = async () => {
        await guard(false, async () => { inspections++; return {
          one_time: once, password_protected: password, tap_required: once || password,
        }; });
        reads++;
      };
      if (once || password) {
        await assert.rejects(read(), captureProtectionRequired, medium);
        assert.equal(reads, 0, 'no read, password prompt or consumption before denial');
      } else { await read(); assert.equal(reads, 1); }
      assert.equal(inspections, 1);
    }
  }
  await assert.rejects(guard(false, async () => { throw Error('inspection rejected'); }), /inspection rejected/);
  await assert.rejects(guard(false, async () => ({})), captureProtectionRequired, 'unknown policy fails closed');
  await guard(true, async () => { throw Error('should not inspect here'); });
  assert.match(captureProtectionHint(false), /Aktiviere/);
  assert.match(captureProtectionHint(true), /Enable/);

  let finish;
  const deferred = createCapturePolicy({ ...deps, load: async () => ({ enabled: false, configurable: true }),
    acquire: () => ({ ready: new Promise(r => { finish = r; }), release: async () => {} }) });
  await deferred.initialize();
  const enabling = deferred.setEnabled(true);
  await new Promise(r => setImmediate(r));
  assert.equal(deferred.protectedReadsAllowed(), false, 'native installation must finish before granting reads');
  finish(); await enabling; assert.equal(deferred.protectedReadsAllowed(), true);
  const oldBuild = createCapturePolicy({ ...deps, load: async () => ({ enabled: true, configurable: false }) });
  await oldBuild.initialize(); await assert.rejects(oldBuild.setEnabled(false), /unavailable/);
  for (const broken of [
    { load: async () => { throw Error('load'); } },
    { acquire: () => ({ ready: Promise.reject(Error('prevent')), release: async () => {} }) },
  ]) {
    const failed = createCapturePolicy({ ...deps, ...broken }); await failed.initialize();
    assert.equal(failed.snapshot().state, 'error'); assert.equal(failed.protectedReadsAllowed(), false);
  }
  for (const broken of [
    { save: async () => { throw Error('save'); } },
    { conceal: async () => { throw Error('conceal'); } },
    { acquire: () => ({ ready: Promise.resolve(), release: async () => { throw Error('release'); } }) },
  ]) {
    const failed = createCapturePolicy({ ...deps, load: async () => ({ enabled: true, configurable: true }), ...broken });
    await failed.initialize(); await assert.rejects(failed.setEnabled(false));
    assert.equal(failed.snapshot().state, 'error'); assert.equal(failed.protectedReadsAllowed(), false);
  }

  stored = true; h.policy = createCapturePolicy(deps); await h.policy.initialize();
  await act(async () => { tree = create(React.createElement(CaptureProtectionSettings)); });
  let toggle = () => tree.root.findByProps({ testID: 'capture-protection-toggle' });
  assert.equal(toggle().props.value, true);
  await act(async () => toggle().props.onValueChange(false));
  assert.equal(h.policy.snapshot().enabled, true, 'confirmation must precede release');
  assert.match(JSON.stringify(tree.toJSON()), /Einmal- und passwortgeschützte/);
  await act(async () => tree.root.findByProps({ testID: 'confirm-allow-capture' }).props.onPress());
  assert.equal(h.policy.snapshot().enabled, false);
  assert.equal(toggle().props.value, false);
  await act(async () => toggle().props.onValueChange(true));
  assert.equal(h.policy.snapshot().enabled, true);
  h.language = 'en'; await act(async () => tree.update(React.createElement(CaptureProtectionSettings)));
  assert.match(JSON.stringify(tree.toJSON()), /Prevent screen captures/);
  assert.match(JSON.stringify(tree.toJSON()), /one-time and password-protected/);
  await act(async () => tree.unmount()); tree = null;

  const source = async p => readFile(path.join(root, p), 'utf8');
  const lab = await source('modules/qyveil-ratchet-probe/ios/IsolatedRatchetLab.swift');
  const nativeRead = lab.slice(lab.indexOf('func read('), lab.indexOf('// Called only after an explicit'));
  assert.ok(nativeRead.indexOf('"operation":"Inspect"') < nativeRead.indexOf('["operation":"Read"'));
  for (const flag of ['one_time', 'password_protected', 'tap_required']) assert.ok(nativeRead.includes(`policy["${flag}"] as? Bool == false`));
  assert.ok(nativeRead.includes('promise.reject("SCREEN_CAPTURE_PROTECTION_REQUIRED"'));
  const privacy = await source('modules/cryptlink-guard/ios/CryptLinkPrivacyModule.swift');
  assert.ok(privacy.indexOf('PrivacySession.cancel()', privacy.indexOf('AsyncFunction("setCaptureProtection")')) <
    privacy.indexOf('UserDefaults.standard.set(!enabled'));
  assert.match(privacy, /guard captureEnabled else \{ return \}/);
  assert.ok(privacy.includes('cancel(); coverWindows()'), 'background covers must remain unconditional');
  for (const p of ['modules/qyveil-call-candidate/ios/QyveilSystemCalls.swift',
    'modules/qyveil-call-candidate/ios/native/QyveilLiveCallNative.mm',
    'modules/qyveil-ratchet-probe/ios/IsolatedRatchetLab.swift']) {
    assert.ok((await source(p)).includes('Qyveil.captureProtectionDisabled.v1'), p);
  }
  const wrappers = await source('lib/ratchet-lab.ts');
  assert.equal((wrappers.match(/await requireProtectedCapture\(id, receipt, production\)/g) || []).length, 2);
  assert.match(await source('app/(tabs)/settings.tsx'), /<CaptureProtectionSettings(?:\s+embedded)?\s*\/>/);
  console.log('PASS: default-on/persistent opt-out, serialized safe transitions, fail-closed errors, native-install readiness, all protected-policy combinations before reads, DE/EN settings/confirmation, native read-gate and call/lifecycle source contracts. Native contracts are source checks, not iPhone capture evidence.');
} finally {
  if (tree) await act(async () => tree.unmount());
  delete globalThis.__capturePrefs;
  await rm(temp, { recursive: true, force: true });
}
