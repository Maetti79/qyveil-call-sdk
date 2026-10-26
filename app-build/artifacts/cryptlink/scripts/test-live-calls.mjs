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
        if (v.action === 'prepare') { assert.equal(h.media, false); h.nativeID = v.callId; return { prepared: true }; }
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
        contents: `export {liveCalls} from './lib/live-calls/controller'; export {callBus} from './lib/live-calls/bus'; export {callPreferences} from './lib/live-calls/preferences'; export * from './lib/live-calls/protocol';`,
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
              : path.endsWith('/service') ? `${h} export const transportService={openCall:()=>h.open()};`
              : `${h} export default {getItem:async()=>h.rawPreferences===undefined?JSON.stringify(h.settings):h.rawPreferences,setItem:async(key,value)=>{if(h.storageFails)throw Error('storage failure');h.settings=JSON.parse(value)}};`;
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
    await a.liveCalls.start('contact', 'Bob', mode);
    await waitFor(() => b.liveCalls.getSnapshot().phase === 'incoming');
    assert.equal(ha.media, false); assert.equal(hb.media, false); checks++;
    await b.liveCalls.accept();
    await waitFor(() => a.liveCalls.getSnapshot().phase === 'active' && b.liveCalls.getSnapshot().phase === 'active');
    assert.deepEqual(ha.installed, hb.installed); checks++;
    assert.equal(a.liveCalls.getSnapshot().speaker, mode === 'video');
    a.liveCalls.speaker();
    await waitFor(() => a.liveCalls.getSnapshot().speaker === (mode !== 'video'));
    assert.equal(ha.events.findLast(e => e.action === 'speaker').enabled, mode !== 'video'); checks++;
    assert.equal(b.liveCalls.getSnapshot().name, 'Alice'); checks++;
    a.liveCalls.mute(); await waitFor(() => a.liveCalls.getSnapshot().muted); checks++;
    if (mode === 'video') { a.liveCalls.camera(); await waitFor(() => !a.liveCalls.getSnapshot().camera); checks++; }
    a.liveCalls.hangup();
    await waitFor(() => !ha.media && !hb.media && b.liveCalls.getSnapshot().phase === 'ended'); checks++;
    await reset();
  }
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
  console.log(`PASS ${checks} live-call protocol/controller checks; native media is simulated, not device evidence.`);
} finally {
  for (const peer of Object.values(peers)) peer.liveCalls.suspend();
  delete global.__qyveilCallsTest;
  await rm(directory, { recursive: true, force: true });
}
