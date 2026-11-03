// Real controller + protocol, two isolated JS peers, simulated native media.
// This does NOT claim Apple compilation, encoded-frame or device qualification.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { randomBytes, createHash } from 'node:crypto';
const require = createRequire(import.meta.url);
const root = resolve(import.meta.dirname, '..');
const directory = await mkdtemp(join(tmpdir(), 'qyveil-live-calls-'));
const peers = {};
let sessions = 0, checks = 0, mutate = null, exporterMismatch = false;
global.__qyveilCallsTest = {};
const sdp = role => `v=0\r\na=fingerprint:sha-256 ${role === 'offer' ? 'AA' : 'BB'}:CC\r\n`;
function harness(side) {
  const h = {
    settings: { audio: true, video: true }, storageFails: false, events: [], installed: null, media: false,
    changeSettings(value) { return peers[side].callPreferences.save({ ...h.settings, ...value }); },
    handler: null, nativeID: '', generation: 0,
    native: {
      liveCallVersion: () => 1,
      addListener(name, fn) { h.handler = fn; return { remove() {} }; },
      async callCommand(v) {
        h.events.push(structuredClone(v));
        if (v.action === 'stop') {
          h.media = false; h.installed = null; h.generation++; return {};
        }
        if (v.action === 'prepare') {
          assert.equal(h.media, false);
          if (h.native.systemCallVersion) {
            assert.equal(v.callId, h.systemID, 'Media preparation belongs to the current system call');
            assert.equal(h.systemAnswered, true, 'No media preparation before the actual system answer/start action');
          }
          h.nativeID = v.callId; return { prepared: true };
        }
        assert.equal(v.callId, h.nativeID, 'Native command binds call ID');
        if (v.action === 'offer' || v.action === 'answer') return { sdp: sdp(v.action) };
        if (v.action === 'install') {
          assert.equal(h.media, false, 'No media before key installation');
          assert.equal(Object.keys(v.keys).length, 4);
          assert.equal(new Set(Object.values(v.keys)).size, 4, 'Directional audio/video key separation');
          for (const value of Object.values(v.keys)) assert.match(value, /^[a-f0-9]{64}$/);
          h.installed = structuredClone(v.keys); return { installed: true };
        }
        if (v.action === 'activate') {
          assert.ok(h.installed, 'No activation without exporter-derived keys');
          assert.ok(global.__qyveilCallsTest[side === 'a' ? 'b' : 'a'].installed,
            'Peer installed keys before local activation');
          h.media = true; return { active: true, connected: true };
        }
        if (v.action === 'audio-diagnostics') {
          if (h.diagnosticsFail) throw Error('Diagnostic unavailable');
          return { sent: 120, received: 110, samples: 48000, micLevel: .25,
            micLevelAvailable: true, remoteLevelAvailable: true,
            remoteLevel: .5, volume: .8, inputAvailable: true, audioEnabled: true,
            playoutAvailable: true, playing: true, recording: true,
            route: 'speaker', rawStats: 'must-not-be-exposed' };
        }
        return {};
      },
    },
    async engine(v) {
      if (v.operation === 'CallStatus') return { version: 1 };
      if (v.operation === 'List') return { connections: [{ id: 'contact', name: side === 'a' ? 'Bob' : 'Alice' }] };
      if (v.operation === 'CallExport') return {
        key: createHash('sha256').update(`test-only-MLS-root:${v.context}:${exporterMismatch && side === 'b' ? 'wrong' : ''}`).digest('base64url'),
        epoch: 1, own: side, peer: side === 'a' ? 'b' : 'a',
      };
      throw Error('Unexpected engine operation');
    },
    async open() {
      if (peers.a.callBus.get('contact') && peers.b.callBus.get('contact')) return;
      const session = `session-${++sessions}`;
      const a = { connection: 'contact', session, own: 'a', peer: 'b', iceServers: [] };
      const b = { connection: 'contact', session, own: 'b', peer: 'a', iceServers: [] };
      a.send = value => {
        const packet = structuredClone(value);
        if (mutate) mutate(packet, 'a');
        queueMicrotask(() => peers.b.callBus.receive(b, packet));
      };
      b.send = value => {
        const packet = structuredClone(value);
        if (mutate) mutate(packet, 'b');
        queueMicrotask(() => peers.a.callBus.receive(a, packet));
      };
      peers.a.callBus.open(a); peers.b.callBus.open(b);
    },
  };
  return h;
}
try {
  for (const side of ['a', 'b']) {
    global.__qyveilCallsTest[side] = harness(side);
    const out = join(directory, `${side}.cjs`);
    await build({
      stdin: {
        contents: `export {liveCalls} from './lib/live-calls/controller'; export {callBus} from './lib/live-calls/bus'; export {callPreferences} from './lib/live-calls/preferences'; export * from './lib/live-calls/protocol'; export * from './lib/live-calls/audio-diagnostics'; export * from './lib/live-calls/setup-errors';`,
        resolveDir: root, loader: 'ts',
      },
      bundle: true, platform: 'node', format: 'cjs', outfile: out,
      plugins: [{
        name: 'native-test-boundaries',
        setup(b) {
          b.onResolve({ filter: /^(react-native|expo|expo-crypto|@react-native-async-storage\/async-storage)$|ratchet-lab$|transport\/service$/ },
            args => ({ path: args.path, namespace: 'call-mocks' }));
          b.onLoad({ filter: /.*/, namespace: 'call-mocks' }, ({ path }) => {
            const h = `const h=global.__qyveilCallsTest.${side};`;
            const contents = path === 'react-native' ? `export const Platform={OS:'ios'};`
              : path === 'expo' ? `${h} export const requireOptionalNativeModule=()=>h.native;`
              : path === 'expo-crypto' ? `import {randomBytes} from 'node:crypto'; export const getRandomBytes=n=>new Uint8Array(randomBytes(n));`
              : path.endsWith('ratchet-lab') ? `${h} export const labRequest=v=>h.engine(v);`
              : path.endsWith('/service') ? `${h} export const transportService={openCall:()=>h.open(),
                endCall:async(connection,id)=>{h.endedRing=id},
                watchCall:async(connection,id,ended)=>{h.ringEnded=ended;return ()=>{h.ringEnded=null}}};`
              : `${h} export default {
                getItem:async(key)=>{
                  // Calls are available in Secure; keep the real policy loaded,
                  // rather than feeding call-preference JSON into its own key.
                  if(key==='qyveil.security-profile.v1')return 'secure';
                  if(key!=='qyveil-live-call-preferences-v1')throw Error('Unexpected storage key');
                  return h.rawPreferences===undefined?JSON.stringify(h.settings):h.rawPreferences;
                },
                setItem:async(key,value)=>{
                  if(key!=='qyveil-live-call-preferences-v1')throw Error('Unexpected storage key');
                  if(h.storageFails)throw Error('storage failure');h.settings=JSON.parse(value);
                }};`;
            return { contents, loader: 'js' };
          });
        },
      }],
    });
    peers[side] = require(out);
  }
  const a = peers.a, b = peers.b, ha = global.__qyveilCallsTest.a, hb = global.__qyveilCallsTest.b;
  async function waitFor(fn) {
    for (let i = 0; i < 150; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 2)); }
    throw Error(`Condition not reached: ${JSON.stringify([a.liveCalls.getSnapshot(), b.liveCalls.getSnapshot()])}`);
  }
  async function reset() {
    a.liveCalls.hangup(); b.liveCalls.hangup(); await new Promise(r => setTimeout(r, 5));
    a.liveCalls.dismiss(); b.liveCalls.dismiss();
    for (const p of [a, b]) { const link = p.callBus.get('contact'); if (link) p.callBus.close(link); }
    ha.events = []; hb.events = [];
    ha.settings = { audio: true, video: true }; hb.settings = { audio: true, video: true };
    mutate = null; exporterMismatch = false;
    await a.liveCalls.initialize(); await b.liveCalls.initialize();
  }
  await reset();
  for (const mode of ['audio', 'video']) {
    const eventsBeforePick = ha.events.length;
    const sessionsBeforePick = sessions;
    a.liveCalls.choose('contact', 'Bob');
    assert.equal(a.liveCalls.getSnapshot().phase, 'selecting');
    assert.equal(ha.events.length, eventsBeforePick, 'Picker does not touch native media');
    assert.equal(sessions, sessionsBeforePick, 'Picker does not establish P2P signaling');
    assert.equal(ha.media, false); checks++;
    a.liveCalls.dismiss();
    assert.equal(a.liveCalls.getSnapshot().phase, 'idle');
    assert.equal(ha.events.length, eventsBeforePick); checks++;
    a.liveCalls.choose('contact', 'Bob');
    await a.liveCalls.start('contact', 'Bob', mode);
    await waitFor(() => b.liveCalls.getSnapshot().phase === 'incoming');
    assert.equal(ha.media, false); assert.equal(hb.media, false); checks++;
    await b.liveCalls.accept();
    await waitFor(() => a.liveCalls.getSnapshot().phase === 'active' && b.liveCalls.getSnapshot().phase === 'active');
    assert.deepEqual(ha.installed, hb.installed); checks++;
    await a.liveCalls.refreshAudioDiagnostics();
    const diagnostics = a.liveCalls.getSnapshot().audioDiagnostics;
    assert.equal(diagnostics.sent, 120);
    assert.equal(diagnostics.received, 110);
    assert.equal(diagnostics.playoutAvailable, true);
    assert.equal(diagnostics.playing, true);
    assert.equal(diagnostics.recording, true);
    assert.equal(diagnostics.rawStats, undefined); checks++;
    assert.equal(a.parseAudioDiagnostics({ ...diagnostics, micLevel: NaN }), undefined);
    assert.equal(a.parseAudioDiagnostics({ ...diagnostics, received: -1 }), undefined);
    assert.equal(a.parseAudioDiagnostics({ ...diagnostics, route: 'private-device-name' }), undefined);
    assert.equal(a.parseAudioDiagnostics({ ...diagnostics, audioEnabled: 'true' }), undefined); checks++;
    assert.equal(a.parseAudioDiagnostics({ ...diagnostics, playing: 'true' }), undefined);
    assert.equal(a.parseAudioDiagnostics({ ...diagnostics, playing: false }).playing, false);
    const oldBridge = { ...diagnostics };
    delete oldBridge.playoutAvailable; delete oldBridge.playing; delete oldBridge.recording;
    assert.equal(a.parseAudioDiagnostics(oldBridge).playoutAvailable, false);
    assert.equal(a.parseAudioDiagnostics(oldBridge).playing, false); checks++;
    ha.diagnosticsFail = true;
    await a.liveCalls.refreshAudioDiagnostics();
    assert.equal(a.liveCalls.getSnapshot().phase, 'active');
    assert.equal(ha.media, true);
    ha.diagnosticsFail = false; checks++;
    assert.equal(a.liveCalls.getSnapshot().speaker, mode === 'video');
    a.liveCalls.speaker();
    await waitFor(() => a.liveCalls.getSnapshot().speaker === (mode !== 'video'));
    assert.equal(ha.events.findLast(e => e.action === 'speaker').enabled, mode !== 'video'); checks++;
    assert.equal(b.liveCalls.getSnapshot().name, 'Alice'); checks++;
    a.liveCalls.mute(); await waitFor(() => a.liveCalls.getSnapshot().muted); checks++;
    if (mode === 'video') { a.liveCalls.camera(); await waitFor(() => !a.liveCalls.getSnapshot().camera); checks++; }
    a.liveCalls.hangup();
    await waitFor(() => !ha.media && !hb.media && b.liveCalls.getSnapshot().phase === 'ended'); checks++;
    assert.equal(a.liveCalls.getSnapshot().audioDiagnostics, undefined); checks++;
    await reset();
  }
  await ha.changeSettings({ audio: false });
  a.liveCalls.choose('contact', 'Bob');
  const disabledEvents = ha.events.length;
  await assert.rejects(a.liveCalls.start('contact', 'Bob', 'audio'), /Enable this call type/);
  assert.equal(a.liveCalls.getSnapshot().phase, 'selecting');
  assert.equal(ha.events.length, disabledEvents);
  a.liveCalls.dismiss(); checks++;
  await ha.changeSettings({ audio: true });
  await hb.changeSettings({ audio: false });
  await a.liveCalls.start('contact', 'Bob', 'audio');
  await waitFor(() => a.liveCalls.getSnapshot().phase === 'error');
  assert.match(a.liveCalls.getSnapshot().error, /disabled/);
  assert.equal(hb.events.some(e => e.action === 'prepare'), false); checks++;
  await reset();
  exporterMismatch = true;
  await a.liveCalls.start('contact', 'Bob', 'audio');
  await waitFor(() => b.liveCalls.getSnapshot().phase === 'incoming');
  await b.liveCalls.accept();
  await waitFor(() => a.liveCalls.getSnapshot().phase === 'error');
  assert.equal(ha.media || hb.media, false); checks++;
  await reset();
  mutate = (v, side) => { if (side === 'b' && v.kind === 'answer') v.proof = '0'.repeat(64); };
  await a.liveCalls.start('contact', 'Bob', 'video');
  await waitFor(() => b.liveCalls.getSnapshot().phase === 'incoming');
  await b.liveCalls.accept(); await waitFor(() => a.liveCalls.getSnapshot().phase === 'error');
  assert.equal(ha.media || hb.media, false); checks++;
  await reset();
  await a.liveCalls.start('contact', 'Bob', 'audio');
  await waitFor(() => b.liveCalls.getSnapshot().phase === 'incoming');
  b.liveCalls.decline(); await waitFor(() => a.liveCalls.getSnapshot().phase === 'error');
  assert.match(a.liveCalls.getSnapshot().error, /declined/); checks++;
  await reset();
  await a.liveCalls.start('contact', 'Bob', 'audio');
  await waitFor(() => b.liveCalls.getSnapshot().phase === 'incoming');
  a.liveCalls.suspend(); await waitFor(() => !ha.media);
  await assert.rejects(a.liveCalls.start('contact', 'Bob', 'audio')); checks++;
  await reset();
  for (const mode of ['audio', 'video']) {
    await reset();
    await a.liveCalls.start('contact', 'Bob', mode);
    await waitFor(() => b.liveCalls.getSnapshot().phase === 'incoming');
    await hb.changeSettings({ [mode]: false });
    await waitFor(() => a.liveCalls.getSnapshot().phase === 'error');
    assert.match(a.liveCalls.getSnapshot().error, /disabled/);
    assert.equal(hb.media, false); checks++;
    await reset();
    await a.liveCalls.start('contact', 'Bob', mode);
    await waitFor(() => b.liveCalls.getSnapshot().phase === 'incoming');
    await b.liveCalls.accept();
    await waitFor(() => a.liveCalls.getSnapshot().phase === 'active');
    await hb.changeSettings({ [mode === 'audio' ? 'video' : 'audio']: false });
    assert.equal(b.liveCalls.getSnapshot().phase, 'active'); checks++;
    hb.storageFails = true;
    await assert.rejects(hb.changeSettings({ [mode]: false }));
    assert.equal(b.liveCalls.getSnapshot().phase, 'active');
    assert.equal(b.callPreferences.current()[mode], true); checks++;
    hb.storageFails = false;
    await hb.changeSettings({ [mode]: false });
    await waitFor(() => a.liveCalls.getSnapshot().phase === 'ended' && !ha.media && !hb.media);
    checks++;
  }
  // A late successful or failed control command belongs only to its old call.
  for (const reject of [false, true]) {
    await reset();
    await a.liveCalls.start('contact', 'Bob', 'audio');
    await waitFor(() => b.liveCalls.getSnapshot().phase === 'incoming');
    await b.liveCalls.accept();
    await waitFor(() => a.liveCalls.getSnapshot().phase === 'active');
    const original = ha.native.callCommand;
    let finish;
    ha.native.callCommand = v => v.action === 'mute'
      ? new Promise((resolve, fail) => { finish = () => reject ? fail(Error('late')) : resolve({}); })
      : original(v);
    a.liveCalls.mute();
    a.liveCalls.hangup();
    await new Promise(resolve => setTimeout(resolve, 5));
    ha.native.callCommand = original;
    await a.liveCalls.start('contact', 'Bob', 'audio');
    await waitFor(() => b.liveCalls.getSnapshot().phase === 'incoming');
    await b.liveCalls.accept();
    await waitFor(() => a.liveCalls.getSnapshot().phase === 'active');
    finish();
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(a.liveCalls.getSnapshot().phase, 'active');
    assert.equal(a.liveCalls.getSnapshot().muted, false); checks++;
  }
  await reset();
  for (const raw of [null, '{invalid']) {
    await a.liveCalls.start('contact', 'Bob', 'audio');
    await waitFor(() => b.liveCalls.getSnapshot().phase === 'incoming');
    await b.liveCalls.accept();
    await waitFor(() => a.liveCalls.getSnapshot().phase === 'active');
    hb.rawPreferences = raw;
    if (raw === null) await b.callPreferences.load();
    else await assert.rejects(b.callPreferences.load());
    assert.deepEqual(b.callPreferences.current(), { audio: false, video: false });
    await waitFor(() => a.liveCalls.getSnapshot().phase === 'ended' && !ha.media && !hb.media);
    delete hb.rawPreferences;
    checks++;
    await reset();
  }
  // Exercise the real controller with an explicit CallKit boundary. These
  // fixtures do not stand in for execution of Apple's CXProvider on an iPhone.
  await reset();
  for (const h of [ha, hb]) {
    h.systemID = ''; h.systemAnswered = false; h.systemEvents = [];
    h.native.systemCallVersion = () => 1;
    h.native.systemCallCommand = async value => {
      h.systemEvents.push(structuredClone(value));
      if (value.action === 'start' || value.action === 'incoming') {
        if (value.action === 'incoming' && h.pendingRing?.callId === value.callId) {
          assert.equal(value.session,h.pendingRing.session);
          assert.equal(value.mode,h.pendingRing.mode);
          assert.equal(value.expires,h.pendingRing.expires);
          return {reported:true,answered:h.systemAnswered};
        }
        assert.equal(h.systemID, '');
        assert.equal(h.media, false);
        h.systemID = value.callId;
        h.systemAnswered = value.action === 'start';
        return value.action === 'incoming' ? { reported: true } : { requested: true };
      }
      if (h.systemID !== value.callId) throw Error('Retired system call');
      if (value.action === 'authorize') {
        assert.equal(h.systemAnswered, true);
        assert.equal(h.media, false);
        return {authorized:true};
      }
      if (value.action === 'answer') {
        assert.equal(h.media, false);
        h.systemAnswered = true;
        h.handler({ type: 'system-answer', callId: value.callId });
        return { requested: true };
      }
      if (value.action === 'connected') {
        assert.equal(h.media, true);
        assert.ok(h.installed, 'System-connected status cannot precede protected media');
        return { connected: true };
      }
      if (value.action === 'mute') {
        await h.native.callCommand({ action: 'mute', callId: value.callId, muted: value.muted });
        h.handler({ type: 'system-muted', callId: value.callId, muted: value.muted });
        return { requested: true };
      }
      if (value.action === 'end') {
        h.systemID = ''; h.systemAnswered = false;
        return { ended: true };
      }
      throw Error('Unexpected system action');
    };
  }
  for (const mode of ['audio', 'video']) {
    await reset();
    ha.systemEvents.length = 0; hb.systemEvents.length = 0;
    await a.liveCalls.start('contact', 'Bob', mode);
    await waitFor(() => b.liveCalls.getSnapshot().phase === 'incoming');
    assert.equal(ha.systemEvents[0].action, 'start');
    assert.equal(hb.systemEvents[0].action, 'incoming');
    assert.equal(ha.systemEvents[0].callId, hb.systemEvents[0].callId);
    assert.equal(ha.systemEvents[0].mode, mode);
    assert.equal(hb.media, false);
    assert.equal(hb.events.some(v => v.action === 'install'), false);
    checks += 6;
    if (mode === 'audio') {
      await b.liveCalls.accept();
      assert.equal(hb.systemEvents.filter(v => v.action === 'answer').length, 1);
    } else {
      // iOS answer action, not another in-app answer transaction.
      hb.systemAnswered = true;
      hb.handler({ type: 'system-answer', callId: hb.systemID });
      await waitFor(() => b.liveCalls.getSnapshot().phase === 'active');
      assert.equal(hb.systemEvents.some(v => v.action === 'answer'), false);
    }
    await waitFor(() => a.liveCalls.getSnapshot().phase === 'active');
    assert.equal(ha.systemEvents.filter(v => v.action === 'connected').length, 1);
    assert.equal(hb.systemEvents.filter(v => v.action === 'connected').length, 1);
    checks += 3;
    a.liveCalls.mute();
    await waitFor(() => a.liveCalls.getSnapshot().muted === true);
    assert.equal(ha.systemEvents.at(-1).action, 'mute'); checks++;
    hb.handler({ type: 'system-end', callId: 'f'.repeat(32) });
    hb.handler({ type: 'system-muted', callId: 'f'.repeat(32), muted: true });
    hb.handler({});
    assert.equal(b.liveCalls.getSnapshot().phase, 'active');
    assert.equal(b.liveCalls.getSnapshot().muted, false); checks += 2;
    const oldID = hb.systemID;
    hb.handler({ type: 'system-end', callId: oldID });
    await waitFor(() => a.liveCalls.getSnapshot().phase === 'ended' && !ha.media && !hb.media);
    hb.handler({ type: 'system-answer', callId: oldID });
    assert.equal(b.liveCalls.getSnapshot().phase, 'ended');
    assert.equal(hb.media, false); checks += 2;
  }
  // No foreground/system-call failure may activate a fallback media path.
  const originalSystemA = ha.native.systemCallCommand;
  const originalSystemB = hb.native.systemCallCommand;
  // Native messages are intentionally allowlisted. Cover both promise rejection
  // and the event-before-promise race without relying on real CallKit behavior.
  for (const reason of ['callkit-transaction-2','system-call-busy',
    'system-call-requires-unlocked-foreground','invalid-system-call-expiry',
    'SECRET-CONTACT-NAME https://private.invalid/credential']) {
    await reset();
    ha.native.systemCallCommand = async value => {
      if (value.action === 'start') throw Error(reason);
      return originalSystemA(value);
    };
    await a.liveCalls.start('contact','Bob','audio');
    assert.equal(a.liveCalls.getSnapshot().phase,'error');
    assert.equal(a.liveCalls.getSnapshot().error,'System call control failed');
    assert.equal(a.liveCalls.getSnapshot().systemDiagnostic,
      `start / ${reason.startsWith('SECRET-')?'unknown':reason}`);
    assert.equal(ha.media,false);
    checks++;
  }
  await reset();
  ha.native.systemCallCommand = async value => {
    if (value.action === 'start') {
      ha.handler({type:'system-failure',callId:value.callId,action:'start',reason:'callkit-transaction-6'});
      throw Error('retired-system-call');
    }
    return originalSystemA(value);
  };
  await a.liveCalls.start('contact','Bob','audio');
  assert.equal(a.liveCalls.getSnapshot().systemDiagnostic,'start / callkit-transaction-6',
    'Event failure diagnostic survives the later rejected start promise');
  assert.equal(ha.media,false); checks++;
  await reset();
  ha.native.systemCallCommand = async value => {
    if (value.action === 'authorize') throw Error('pin-or-ring-authorization-required');
    return originalSystemA(value);
  };
  await a.liveCalls.start('contact','Bob','audio');
  assert.equal(a.liveCalls.getSnapshot().systemDiagnostic,'authorize / pin-or-ring-authorization-required');
  assert.equal(ha.media,false); checks++;
  ha.native.systemCallCommand=originalSystemA;
  for (const failed of ['start', 'incoming', 'answer', 'connected']) {
    await reset();
    const target = failed === 'start' ? ha : hb;
    const original = target.native.systemCallCommand;
    target.native.systemCallCommand = async value => {
      if (value.action === failed) throw Error('System failure');
      return original(value);
    };
    await a.liveCalls.start('contact', 'Bob', 'audio');
    if (failed === 'answer' || failed === 'connected') {
      await waitFor(() => b.liveCalls.getSnapshot().phase === 'incoming');
      await b.liveCalls.accept();
    }
    await waitFor(() => (failed === 'start' ? a : b).liveCalls.getSnapshot().phase === 'error');
    await waitFor(() => !ha.media && !hb.media);
    if (failed !== 'connected') assert.equal(target.events.some(v => v.action === 'install'), false,
      'A failed system start/answer must not acquire media keys through a fallback');
    checks++;
    target.native.systemCallCommand = original;
  }
  await reset();
  await a.liveCalls.start('contact', 'Bob', 'audio');
  await waitFor(() => b.liveCalls.getSnapshot().phase === 'incoming');
  let finishAnswer;
  hb.native.systemCallCommand = value => value.action === 'answer'
    ? new Promise((resolve, reject) => { finishAnswer = () => originalSystemB(value).then(resolve, reject); })
    : originalSystemB(value);
  const waitingAnswer = b.liveCalls.accept();
  await waitFor(() => !!finishAnswer);
  b.liveCalls.hangup();
  await waitFor(() => !ha.media && !hb.media);
  hb.native.systemCallCommand = originalSystemB;
  await reset();
  await a.liveCalls.start('contact', 'Bob', 'video');
  await waitFor(() => b.liveCalls.getSnapshot().phase === 'incoming');
  finishAnswer(); await waitingAnswer;
  assert.equal(b.liveCalls.getSnapshot().phase, 'incoming');
  assert.equal(hb.media, false);
  checks += 2;
  await reset();
  ha.native.systemCallVersion = () => 99;
  await a.liveCalls.start('contact', 'Bob', 'audio');
  assert.equal(a.liveCalls.getSnapshot().phase, 'error');
  assert.equal(ha.media, false); checks += 2;
  ha.native.systemCallVersion = () => 1;
  ha.native.systemCallCommand = originalSystemA;
  hb.native.systemCallCommand = originalSystemB;
  await reset();
  const base = { connection: 'contact', session: 'session', caller: 'a', callee: 'b',
    id: 'a'.repeat(32), nonceA: 'a'.repeat(64), nonceB: 'b'.repeat(64),
    mode: 'audio', offer: sdp('offer'), answer: sdp('answer') };
  const context = a.callContext(base);
  for (const field of Object.keys(base)) {
    const value = field === 'mode' ? 'video' : base[field] + 'changed';
    assert.notEqual(a.callContext({ ...base, [field]: value }), context); checks++;
  }
  const material = a.deriveCallMaterial(new Uint8Array(randomBytes(32)), context);
  const proof = a.callProof(material.confirmation, context, 'caller');
  assert.equal(a.verifyCallProof(material.confirmation, context, 'caller', proof), true); checks++;
  assert.equal(a.verifyCallProof(material.confirmation, context, 'callee', proof), false); checks++;
  assert.equal(a.verifyCallProof(material.confirmation, context, 'caller', '0'.repeat(64)), false); checks++;
  for (const input of [
    {}, { v: 1, id: 'a'.repeat(32), kind: 'end', extra: 'bad' },
    { v: 1, id: 'a'.repeat(32), kind: 'confirm', proof: '' },
    { v: 1, id: 'a'.repeat(32), kind: 'offer', mode: 'audio', nonce: 'a'.repeat(64), sdp: sdp('offer'), expires: 0 },
  ]) { assert.throws(() => a.parseCallSignal(input)); checks++; }
  // Cold/locked receiver: the native ring has already been answered, but no
  // JS offer processing, MLS export or media occurs until PIN-gated initialize.
  const originalOpen = ha.open;
  ha.native.systemCallPending = async () => ({pending:false});
  hb.native.systemCallPending = async () => hb.pendingRing ?? {pending:false};
  for (const mode of ['audio','video']) {
    await reset();
    ha.systemEvents.length=0; hb.systemEvents.length=0;
    b.liveCalls.suspend();
    let buffered = [], deferReceiver = true, receiverLink;
    ha.open = async () => {
      const session = '12345678-1234-1234-1234-123456789abc';
      const outgoing = {connection:'contact',session,own:'a',peer:'b',iceServers:[]};
      receiverLink = {connection:'contact',session,own:'b',peer:'a',iceServers:[]};
      outgoing.send = value => {
        const packet=structuredClone(value);
        if(deferReceiver)buffered.push(packet);
        else queueMicrotask(()=>b.callBus.receive(receiverLink,packet));
      };
      receiverLink.send = value => queueMicrotask(()=>a.callBus.receive(outgoing,structuredClone(value)));
      const start=ha.systemEvents.findLast(v=>v.action==='start');
      hb.pendingRing={pending:true,validated:true,answered:true,callId:start.callId,
        mode,session,expires:start.expires};
      hb.systemID=start.callId; hb.systemAnswered=true;
      // CallKit accepts on the lock screen before JS/PIN is available. This
      // notification alone must never wake the media engine or unlock the call.
      hb.handler({type:'system-answer',callId:start.callId});
      a.callBus.open(outgoing);
    };
    await a.liveCalls.start('contact','Bob',mode);
    await waitFor(()=>buffered.some(v=>v.kind==='offer'));
    assert.equal(hb.media,false);
    assert.equal(hb.events.some(v=>v.action==='prepare'),false); checks+=2;
    await b.liveCalls.initialize(); // The ordinary app PIN gate has now succeeded.
    assert.equal(b.liveCalls.getSnapshot().phase,'connecting'); checks++;
    b.callBus.open(receiverLink); deferReceiver=false;
    for(const value of buffered)b.callBus.receive(receiverLink,value);
    await waitFor(()=>b.liveCalls.getSnapshot().phase==='active');
    await waitFor(()=>a.liveCalls.getSnapshot().phase==='active');
    assert.equal(hb.systemEvents.filter(v=>v.action==='answer').length,0,'No second system answer or PIN');
    assert.ok(hb.systemEvents.some(v=>v.action==='authorize'));
    assert.ok(hb.installed); checks+=3;
    hb.pendingRing=undefined;
  }
  // A native end can arrive while a stale pending-snapshot promise is queued.
  await reset(); b.liveCalls.suspend();
  let pendingReply;
  hb.native.systemCallPending = () => new Promise(resolve=>{pendingReply=resolve});
  const pendingInitialize=b.liveCalls.initialize();
  await waitFor(()=>!!pendingReply);
  const retiredID='c'.repeat(32);
  hb.handler({type:'system-end',callId:retiredID});
  pendingReply({pending:true,callId:retiredID,mode:'audio',
    session:'12345678-1234-1234-1234-123456789abc',expires:Date.now()+5000});
  await pendingInitialize;
  assert.notEqual(b.liveCalls.getSnapshot().phase,'connecting'); checks++;
  // Waiting for the authenticated offer/PIN handoff owns the single-call slot.
  const waitingID='d'.repeat(32);
  hb.systemID=waitingID; hb.systemAnswered=true;
  hb.native.systemCallPending=async()=>({pending:true,callId:waitingID,mode:'audio',
    session:'12345678-1234-1234-1234-123456789abc',expires:Date.now()+100});
  await b.liveCalls.initialize();
  assert.throws(()=>b.liveCalls.choose('contact','Alice'),/already running/); checks++;
  await assert.rejects(b.liveCalls.start('contact','Alice','audio'),/already running/); checks++;
  await waitFor(()=>b.liveCalls.getSnapshot().phase==='error');
  assert.equal(b.liveCalls.getSnapshot().error,'Call timed out'); checks++;
  hb.native.systemCallPending=async()=>{throw Error('Bridge unavailable')};
  await b.liveCalls.initialize();
  assert.equal(b.liveCalls.available(),false); checks++;
  hb.native.systemCallPending=async()=>({pending:false});
  // A ring can be accepted by APNs although the sender loses the HTTP reply.
  ha.open=async()=>{throw Error('Reply lost after server commit')};
  await reset(); ha.endedRing=null;
  await a.liveCalls.start('contact','Bob','audio');
  await waitFor(()=>!!ha.endedRing);
  assert.equal(a.liveCalls.getSnapshot().phase,'error'); checks++;
  // Also retire when cancellation happened before the failing reply arrived.
  let rejectRing;
  ha.open=()=>new Promise((resolve,reject)=>{rejectRing=reject});
  await reset();
  const cancelledStart=a.liveCalls.start('contact','Bob','audio');
  await waitFor(()=>!!rejectRing);
  a.liveCalls.hangup(); ha.endedRing=null;
  rejectRing(Error('Reply lost'));
  await cancelledStart; await waitFor(()=>!!ha.endedRing);
  assert.equal(a.liveCalls.getSnapshot().phase,'ended'); checks++;
  ha.open=originalOpen;
  for (const [status, reason] of [[404,'backend'],[401,'permission'],[403,'permission'],
    [409,'registration'],[503,'provider'],[429,'limit'],[500,'unavailable']]) {
    await reset();
    const classified = a.callSetupHTTPError(status);
    assert.equal(classified.reason,reason); checks++;
    ha.open=async()=>{throw classified};
    await a.liveCalls.start('contact','Bob','audio');
    assert.equal(a.liveCalls.getSnapshot().error,a.CALL_SETUP_ERRORS[reason]); checks++;
    assert.equal(ha.media,false); checks++;
  }
  assert.equal(a.callSetupMessage(Error('PRIVATE-TOKEN-SERVER-DETAIL')),a.CALL_SETUP_ERRORS.unavailable); checks++;
  ha.open=originalOpen;
  delete ha.native.systemCallPending; delete hb.native.systemCallPending;
  await reset();
  // A delayed MLS readiness response must not authorize a call after locking.
  const originalEngine = ha.engine;
  let readyReply;
  ha.engine = v => v.operation==='CallStatus'
    ? new Promise(resolve=>{readyReply=resolve}) : originalEngine(v);
  const lateInitialize=a.liveCalls.initialize();
  await waitFor(()=>!!readyReply);
  a.liveCalls.suspend();
  readyReply({version:1}); await lateInitialize;
  assert.equal(a.liveCalls.available(),false); checks++;
  ha.engine=originalEngine;
  await reset();
  console.log(`PASS ${checks} live-call protocol/controller checks; native media is simulated, not device evidence.`);
} finally {
  for (const peer of Object.values(peers)) peer.liveCalls.suspend();
  delete global.__qyveilCallsTest;
  await rm(directory, { recursive: true, force: true });
}
