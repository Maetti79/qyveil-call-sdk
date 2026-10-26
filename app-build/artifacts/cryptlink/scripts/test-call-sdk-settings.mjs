// Runtime-boundary/UI tests; not Apple linking or real media-cipher evidence.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createCipheriv, hkdfSync } from 'node:crypto';

const require = createRequire(import.meta.url);
const React = require('react');
const { create, act } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// Generate public fixture evidence independently with Node/OpenSSL, not the
// implementation used by the app verifier or mocked native boolean claims.
function packetFixture(bits = 256) {
  const key = hkdfSync('sha256', Buffer.alloc(32, 23),
    Buffer.from('qyveil-call-sdk-qualification'), Buffer.alloc(128), bits / 8);
  const iv = Buffer.alloc(12, 7);
  const cipher = createCipheriv(`aes-${bits}-gcm`, key, iv);
  const ciphertext = Buffer.concat([
    cipher.update('Qyveil native AES-256 packet fixture', 'utf8'), cipher.final(), cipher.getAuthTag(),
  ]);
  return { packetFixtureCiphertext: ciphertext.toString('hex'), packetFixtureIV: iv.toString('hex') };
}
const evidence = {
  qualificationVersion: 2,
  sdkIncluded: true, keyProviderFixturePassed: true, distinctSDKClasses: true,
  requestedKeyBits: 256, mediaFramesTested: false, callsAvailable: false, releaseReady: false,
  packetFixtureVersion: 1, packetRoundTripPassed: true,
  packetTamperRejected: true, packetIVRejected: true, packetKeyIndexRejected: true,
  packetMissingKeyRejected: true, packetWrongKeyRejected: true, ...packetFixture(),
};
const state = {
  os: 'ios', language: 'de', missing: false, throwStatus: false, rejectRun: false,
  calls: 0, loads: 0, result: evidence,
  status: { sdkIncluded: true, qualificationVersion: 2, callsAvailable: false, releaseReady: false },
};
globalThis.__callSDKSettings = state;
const temp = await mkdtemp(path.join(tmpdir(), 'qyveil-sdk-settings-'));
let checks = 0;
try {
  const outfile = path.join(temp, 'settings.cjs');
  await build({
    entryPoints: [new URL('../components/CallSDKTestSettings.tsx', import.meta.url).pathname],
    outfile, bundle: true, platform: 'node', format: 'cjs',
    plugins: [{ name: 'native-fixtures', setup(b) {
      b.onResolve({ filter: /^react$/ }, () => ({ path: require.resolve('react'), external: true }));
      b.onResolve({ filter: /^(expo|react-native|@\/components\/ui|@\/hooks\/useColors|@\/providers\/LanguageProvider)$/ },
        args => ({ path: args.path, namespace: 'mock' }));
      b.onLoad({ filter: /.*/, namespace: 'mock' }, args => {
        const modules = {
          'react-native': 'exports.Platform = { get OS() { return s.os; } };',
          'expo': `exports.requireOptionalNativeModule = name => {
            if (name !== 'QyveilCallCandidate') throw new Error('Unexpected native access');
            s.loads++;
            return s.missing ? null : {
              status() { if (s.throwStatus) throw new Error('native'); return s.status; },
              async runQualification(...args) {
                if (args.length) throw new Error('Unexpected test inputs');
                s.calls++;
                if (s.rejectRun) throw new Error('private native error');
                return s.result;
              },
            };
          };`,
          '@/components/ui': "exports.AppText = 'AppText'; exports.Card = 'Card'; exports.Notice = 'Notice'; exports.Action = 'Action';",
          '@/hooks/useColors': "exports.useColors = () => ({ primary: '#0f0', mutedForeground: '#999' });",
          '@/providers/LanguageProvider': 'exports.useLanguage = () => ({ language: s.language });',
        };
        return { contents: 'const s = globalThis.__callSDKSettings;' + modules[args.path], loader: 'js' };
      });
    } }],
  });
  const { CallSDKTestSettings } = require(outfile);
  async function render({ click = false } = {}) {
    let tree;
    await act(async () => { tree = create(React.createElement(CallSDKTestSettings)); });
    const button = tree.root.findByProps({ testID: 'call-sdk-test' });
    const disabled = button.props.disabled;
    if (click && !disabled) {
      await act(async () => {
        button.props.onPress();
        button.props.onPress(); // synchronous duplicate cannot invoke native twice
      });
    }
    const text = JSON.stringify(tree.toJSON());
    await act(async () => { tree.unmount(); });
    return { text, disabled };
  }
  const first = await render();
  assert.equal(state.calls, 0); // never runs at startup/render
  assert.equal(first.disabled, false); checks++;
  let r = await render({ click: true });
  assert.match(r.text, /SDK-Integrationstest bestanden/);
  assert.match(r.text, /Videoanrufe bleiben deaktiviert/);
  assert.equal(state.calls, 1); checks++;
  state.language = 'en';
  r = await render({ click: true });
  assert.match(r.text, /SDK integration test passed/);
  assert.match(r.text, /AES-256 packet independently verified/);
  assert.match(r.text, /does not yet verify media encryption/); checks++;
  for (const change of [
    { keyProviderFixturePassed: false }, { distinctSDKClasses: false },
    { requestedKeyBits: 128 }, { requestedKeyBits: '256' },
    { mediaFramesTested: true }, { callsAvailable: true }, { releaseReady: true },
    { sdkIncluded: 'true' },
    { qualificationVersion: 1 },
    { packetFixtureVersion: 0 }, { packetFixtureVersion: '1' },
    { packetRoundTripPassed: false }, { packetTamperRejected: false },
    { packetIVRejected: false }, { packetKeyIndexRejected: false },
    { packetMissingKeyRejected: false }, { packetWrongKeyRejected: false },
    { packetMissingKeyRejected: 'true' },
    { packetFixtureIV: '00' }, { packetFixtureCiphertext: 'not-hex' },
    { packetFixtureIV: '00'.repeat(100000) },
    // Requested 256/native booleans alone cannot disguise actual AES-128.
    packetFixture(128),
    { packetFixtureCiphertext: undefined }, { packetFixtureIV: undefined },
    { packetFixtureCiphertext: '00' + evidence.packetFixtureCiphertext.slice(2) },
  ]) {
    state.result = { ...evidence, ...change };
    r = await render({ click: true });
    assert.match(r.text, /SDK integration test failed/); checks++;
  }
  // Old native modules are not allowed to produce a new extended PASS.
  state.result = {
    sdkIncluded: true, keyProviderFixturePassed: true, distinctSDKClasses: true,
    requestedKeyBits: 256, mediaFramesTested: false, callsAvailable: false, releaseReady: false,
  };
  r = await render({ click: true });
  assert.match(r.text, /SDK integration test failed/); checks++;
  for (const value of [null, [], {}, 'passed']) {
    state.result = value;
    r = await render({ click: true });
    assert.match(r.text, /SDK integration test failed/); checks++;
  }
  state.result = evidence;
  state.rejectRun = true;
  r = await render({ click: true });
  assert.match(r.text, /could not run/);
  assert.doesNotMatch(r.text, /private native error/); checks++;
  state.rejectRun = false;
  for (const [change, expected] of [
    [{ os: 'web' }, /native iOS build/],
    [{ os: 'ios', missing: true }, /no test module/],
    [{ missing: false, status: { sdkIncluded: false, callsAvailable: false, releaseReady: false } }, /not included/],
    [{ status: { sdkIncluded: true, callsAvailable: false, releaseReady: false } }, /require a new iOS build/],
    [{ throwStatus: true }, /could not be verified/],
    [{ throwStatus: false, status: { sdkIncluded: true, callsAvailable: true, releaseReady: false } }, /could not be verified/],
  ]) {
    Object.assign(state, change);
    const callsBefore = state.calls;
    const loadsBefore = state.loads;
    r = await render({ click: true });
    assert.equal(r.disabled, true);
    assert.equal(state.calls, callsBefore);
    if (state.os === 'web') assert.equal(state.loads, loadsBefore);
    assert.match(r.text, expected); checks++;
  }
  const settings = await readFile(new URL('../app/(tabs)/settings.tsx', import.meta.url), 'utf8');
  assert.match(settings, /<CallSDKTestSettings\s*\/>/); checks++;
  console.log(`${checks} SDK settings/runtime checks passed. No Apple/device/media qualification claimed.`);
} finally {
  delete globalThis.__callSDKSettings;
  await rm(temp, { recursive: true, force: true });
}
