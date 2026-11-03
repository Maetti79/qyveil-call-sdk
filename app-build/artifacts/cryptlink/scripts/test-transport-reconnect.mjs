import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { indexedDB } from 'fake-indexeddb';
import { testServerReuseRecovery } from './test-transport-reconnect-service.mjs';
import { testPullDiscovery } from './test-pull-discovery.mjs';

// Deterministic failures, not a radio/TURN or iOS runtime simulation. Bundle the
// production peer, web RTC factory, guarded inbox and service, not copies.
async function compile(file, mocks = {}) {
  mocks = { './background-scheduled': 'export const backgroundScheduledStatus=async()=>[],stageBackgroundScheduled=async()=>false,cancelBackgroundScheduled=async()=>{},forgetBackgroundScheduled=async()=>{};', ...mocks };
  if (mocks['../ratchet-lab'] && !mocks['../ratchet-lab'].includes('scheduledTransportPacket')) {
    mocks['../ratchet-lab'] += ' export const scheduledTransportPacket=async()=>{throw Error("Unexpected scheduled preparation in reconnect fixture")};';
  }
  const result = await build({
    entryPoints: [new URL(file, import.meta.url).pathname],
    bundle: true, write: false, platform: 'node', format: 'esm', logLevel: 'silent',
    plugins: [{
      name: 'transport-fault-boundaries',
      setup(b) {
        b.onResolve({ filter: /.*/ }, args => mocks[args.path]
          ? { path: args.path, namespace: 'fault' } : undefined);
        b.onLoad({ filter: /.*/, namespace: 'fault' }, args => ({ contents: mocks[args.path], loader: 'js' }));
      },
    }],
  });
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
}
const flush = async () => { for (let i = 0; i < 30; i++) await new Promise(setImmediate); };
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};
const originals = Object.fromEntries(['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'RTCPeerConnection', 'indexedDB']
  .map(k => [k, globalThis[k]]));
const realNow = Date.now;
let now = realNow(), timerID = 0;
const timers = new Map();
const schedule = (fn, delay, interval = 0) => {
  const id = ++timerID; timers.set(id, { fn, at: now + delay, interval }); return id;
};
globalThis.setTimeout = (fn, delay = 0) => schedule(fn, delay);
globalThis.setInterval = (fn, delay) => schedule(fn, delay, delay);
globalThis.clearTimeout = globalThis.clearInterval = id => timers.delete(id);
Date.now = () => now;
globalThis.indexedDB = indexedDB;
async function advance(ms) {
  const target = now + ms;
  while (true) {
    const next = [...timers].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
    if (!next) break;
    const [id, t] = next; now = t.at;
    if (t.interval) t.at += t.interval; else timers.delete(id);
    t.fn(); await flush();
  }
  now = target; await flush();
}
try {
  const { peerSession } = await compile('../lib/transport/peer-session.ts');
  const { createPeer } = await compile('../lib/transport/rtc.web.ts');
  const inbox = await compile('../lib/transport/inbox-web.ts');
  const connection = 'a'.repeat(32), guard = 'd'.repeat(64);
  const packet = JSON.stringify({ domain: 'qyveil-messages-mls3', version: 3, suite: 0x52, connection, body: 'YWJj' });
  const contact = {
    connection, guard, key: Buffer.alloc(32, 7).toString('base64url'),
    epoch: 1, transcript: 'test', own: 'contact-a', peer: 'contact-b', origin: 'https://transport.example',
    local: { address: 'a'.repeat(64) }, remote: { address: 'b'.repeat(64) },
  };
  await inbox.clearWeb(); await inbox.grantWeb(connection, guard);
  class Channel {
    label = 'qyveil-ciphertext-v1'; ordered = true; bufferedAmount = 0; readyState = 'connecting';
    send(data) {
      if (this.throwSend) throw new Error('network send failed');
      if (this.readyState !== 'open') throw new Error('closed channel');
      queueMicrotask(() => this.other?.onmessage?.({ data }));
    }
    close() {
      if (this.readyState === 'closed') return;
      this.readyState = 'closed'; this.onclose?.();
    }
  }
  const sdp = 'v=0\r\na=fingerprint:sha-256 ' + Array(32).fill('AB').join(':') + '\r\n';
  class PC {
    iceConnectionState = 'new'; connectionState = 'new'; signalingState = 'stable';
    constructor(config) { this.config = config; }
    createDataChannel() { this.dc = new Channel(); return this.dc; }
    async createOffer() { return { type: 'offer', sdp }; }
    async createAnswer() { return { type: 'answer', sdp }; }
    async setLocalDescription(value) {
      this.localDescription = value;
      this.signalingState = value.type === 'offer' ? 'have-local-offer' : 'stable';
    }
    async setRemoteDescription(value) {
      this.remoteDescription = value;
      if (value.type === 'offer') {
        this.dc = new Channel();
        this.dc.other = this.other.dc; this.other.dc.other = this.dc;
        this.ondatachannel?.({ channel: this.dc });
      } else {
        this.signalingState = 'stable';
        queueMicrotask(() => {
          for (const pc of [this, this.other]) {
            pc.dc.readyState = 'open'; pc.dc.onopen?.();
          }
        });
      }
    }
    async addIceCandidate() {}
    disconnect(state = 'disconnected') { this.iceConnectionState = state; this.oniceconnectionstatechange?.(); }
    close() { this.connectionState = 'closed'; this.dc?.close(); }
  }
  globalThis.RTCPeerConnection = PC;
  let sequence = 0, randomByte = 0;
  const random = n => new Uint8Array(n).fill(++randomByte);
  function pair(commit = raw => inbox.enqueueWeb(raw, guard), renewals = []) {
    const iceServers = [{ urls: ['turns:relay.example:5349'], username: 'test', credential: 'test' }];
    const a = createPeer(iceServers), b = createPeer(iceServers);
    assert.deepEqual(a.config, { iceServers, bundlePolicy: 'max-bundle' });
    a.other = b; b.other = a;
    const receivers = [];
    const clients = [0, 1].map(i => ({
      async update() {},
      async signaling(_session, receive, close) {
        receivers[i] = receive;
        return { send: payload => queueMicrotask(() => receivers[1 - i]?.(payload)), close() {} };
      },
    }));
    const session = { id: `session-${++sequence}`, expiresAt: now + 120000, iceServers };
    const start = (pc, i, c) => peerSession({ pc, contact: c, session, client: clients[i], random,
      live: () => true, commit, renewal: renewals[i] }).then(peer => ({ peer }), error => ({ error }));
    return { a, b, left: start(a, 0, contact),
      right: start(b, 1, { ...contact, own: contact.peer, peer: contact.own,
        local: contact.remote, remote: contact.local }) };
  }
  // Capability is authenticated inside hello. A one-sided upgrade must never
  // emit a new data frame. Mutual support uses a separate encrypted purpose.
  for (const mutual of [false, true]) {
    const hooks = [], received = [];
    const factory = i => h => {
      hooks[i] = h;
      return { tick() {}, close() {}, receive(value) { received[i] = value; } };
    };
    const peers = pair(undefined, [factory(0), ...(mutual ? [factory(1)] : [])]);
    await advance(1000);
    const left = (await peers.left).peer, right = (await peers.right).peer;
    assert(left && right);
    assert.equal(!!left.renewal, mutual);
    assert.equal(!!right.renewal, mutual);
    if (mutual) {
      const value = { v: 1, kind: 'apply', operation: 'a'.repeat(32), receipt: 'b'.repeat(96) };
      hooks[0].send(value); await flush();
      assert.deepEqual(received[1], value);
      // A bad AEAD frame must retire the session, never reach the coordinator.
      peers.a.dc.send(JSON.stringify({ kind: 'renewal-control', session: 'wrong', payload: 'invalid' }));
      await flush();
      assert.equal(right.isClosed(), true);
    }
    left.close(); right.close();
  }
  // Disconnect during ICE setup: both readiness promises settle, not hang.
  for (const state of ['disconnected', 'failed', 'closed']) {
    const p = pair(); await flush(); p.a.disconnect(state); p.b.disconnect(state);
    assert((await p.left).error); assert((await p.right).error);
  }
  // Actual binary image sender/assembler and durable receiver, not base64 wire.
  const imageHelpers = await compile('../lib/image-attachments/packet.ts');
  const { sha384 } = await import('@noble/hashes/sha2.js');
  const imageBytes = new Uint8Array(70000).fill(93);
  const digest = Buffer.from(sha384(imageBytes)).toString('base64url');
  const imageRaw = imageHelpers.wrapImage(packet, Buffer.from(imageBytes).toString('base64url'), digest);
  const imageCommit = deferred();
  const images = pair(async raw => { await imageCommit.promise; await inbox.enqueueWeb(raw, guard); });
  await advance(1000);
  const progress = []; let imageConfirmed = false;
  const imageSend = (await images.left).peer.send(imageRaw, p => progress.push(p)).then(() => { imageConfirmed = true; });
  await flush();
  assert.equal(progress[0], 0);
  assert.equal(progress.at(-1), 100);
  assert(progress.every((p, i) => p >= 0 && p <= 100 && (!i || p >= progress[i - 1])));
  assert.equal(imageConfirmed, false, '100% local send is not receipt or delivery');
  imageCommit.resolve(); await imageSend;
  assert.equal(imageHelpers.parseImagePacket((await inbox.listWeb())[0].packet).digest, digest);
  images.a.disconnect(); images.b.disconnect(); await flush();
  await inbox.clearWeb(); await inbox.grantWeb(connection, guard);
  // A new authenticated channel after the handover remains usable.
  const gate = deferred();
  const p = pair(async raw => { await gate.promise; await inbox.enqueueWeb(raw, guard); });
  await advance(1000);
  const sender = (await p.left).peer, receiver = (await p.right).peer;
  assert(sender && receiver);
  let confirmed = false;
  const send = sender.send(packet).then(() => { confirmed = true; });
  await flush(); assert.equal(confirmed, false, 'open channel/send is not a storage receipt');
  gate.resolve(); await flush(); await send;
  assert.equal((await inbox.listWeb()).length, 1);
  sender.close(); receiver.close();

  // Drop during an in-flight commit. Releasing the old callback later must
  // not acknowledge the retired session or turn the sender's failure to success.
  await inbox.clearWeb(); await inbox.grantWeb(connection, guard);
  const commitGate = deferred(), commitStarted = deferred(), commitFinished = deferred();
  const interrupted = pair(async raw => {
    commitStarted.resolve(); await commitGate.promise;
    await inbox.enqueueWeb(raw, guard); commitFinished.resolve();
  });
  await advance(1000);
  let interruptedSuccess = false;
  const interruptedSend = (await interrupted.left).peer.send(packet)
    .then(() => { interruptedSuccess = true; }, error => error);
  await commitStarted.promise; interrupted.a.disconnect(); interrupted.b.disconnect();
  assert.match((await interruptedSend).message, /receipt missing/i);
  assert.equal((await inbox.listWeb()).length, 0);
  commitGate.resolve(); await commitFinished.promise; await flush();
  assert.equal(interruptedSuccess, false);
  assert.equal((await inbox.listWeb()).length, 1, 'late commit may persist but cannot assert sender success');

  // Commit succeeds but radio drops before ACK: sender must retry the exact
  // ciphertext, and the real durable inbox must contain only one copy.
  await inbox.clearWeb(); await inbox.grantWeb(connection, guard);
  let lost;
  lost = pair(async raw => { await inbox.enqueueWeb(raw, guard); lost.a.disconnect(); lost.b.disconnect(); });
  await advance(1000);
  const lostSender = (await lost.left).peer;
  const failed = assert.rejects(lostSender.send(packet), /receipt missing/i);
  await flush(); await failed;
  assert.equal(lostSender.isClosed(), true);
  assert.equal((await inbox.listWeb()).length, 1);
  const recovered = pair(); await advance(1000);
  const nextSender = (await recovered.left).peer;
  await nextSender.send(packet);
  assert.equal((await inbox.listWeb()).length, 1, 'lost ACK retransmit is deduplicated by durable inbox');
  // A late old receipt cannot settle an outstanding send on the new channel.
  let done = false;
  const blackhole = recovered.b.dc.onmessage; recovered.b.dc.onmessage = () => {};
  const timed = nextSender.send(packet).then(() => { done = true; }, error => error);
  lost.a.dc.onmessage?.({ data: JSON.stringify({ kind: 'stored', id: 'old', session: 'old' }) });
  await flush(); assert.equal(done, false);
  await advance(15000);
  assert.match((await timed).message, /receipt missing/i);
  assert(nextSender.isClosed(), 'missing ACK retires stalled session within bounded time');
  recovered.b.dc.onmessage = blackhole; (await recovered.right).peer.close();
  const thrown = pair(); await advance(1000);
  thrown.a.dc.throwSend = true;
  await assert.rejects((await thrown.left).peer.send(packet), /receipt missing/i);
  assert((await thrown.left).peer.isClosed()); (await thrown.right).peer.close();

  // Service lifecycle regression: ICE failure -> send failure -> fresh session.
  const events = [], peers = [], sessions = [];
  let status = { state: 'queued', attempts: 0 }, active = 0, maxActive = 0, resends = 0;
  const receipt = deferred();
  globalThis.__transportReconnect = {
    state: { contacts: { [connection]: { ...contact, enabled: true } } },
    credentials: { current: async () => contact.local },
    Client: class {
      origin = contact.origin;
      async pending() { return sessions.filter(s => !s.cancelled); }
      async createTransfer() {
        const existing = sessions.find(s => !s.cancelled && s.expiresAt > now);
        if (existing) return existing;
        const s = { id: `00000000-0000-0000-0000-${String(sessions.length + 1).padStart(12, '0')}`,
          peer: contact.remote.address, expiresAt: now + 120000, ttl: 120, iceServers: [] };
        sessions.push(s); return s;
      }
      async update(id, action) {
        assert.equal(action, 'cancel');
        sessions.find(s => s.id === id).cancelled = true;
      }
      stop() {}
    },
    async engine(r) {
      if (r.operation === 'TransportDeliveries') return { message: { ...status } };
      if (r.operation === 'TransportDelivery') {
        status = { state: r.state, attempts: status.attempts + (r.state === 'sending' ? 1 : 0) };
        events.push(r.state); return;
      }
      if (r.operation === 'Resend') { resends++; return { packet }; }
      throw new Error('Unexpected engine call');
    },
    createPeer() { return { close() {} }; },
    async peerSession({ session }) {
      active++; maxActive = Math.max(maxActive, active);
      let closed = false;
      const close = () => { if (!closed) { closed = true; active--; } };
      const attempt = { session, close, isClosed: () => closed, setup: deferred(),
        async send(raw) {
          assert.equal(raw, packet, 'reconnect resends unchanged ciphertext');
          if (peers.length === 2) { close(); throw new Error('connection lost before receipt'); }
          await receipt.promise;
        } };
      peers.push(attempt);
      try { await attempt.setup.promise; return attempt; } catch (e) { close(); throw e; }
    },
  };
  const ref = 'globalThis.__transportReconnect';
  const { transportService } = await compile('../lib/transport/service.ts', {
    './background': 'export const setScheduledReminder=async()=>{},removeScheduledReminder=async()=>{};',
    '../image-attachments/store': 'export const imageTransferPacket = async(c,m,p)=>p;',
    'expo-crypto': 'export const getRandomBytes = n => new Uint8Array(n).fill(1);',
    'expo/fetch': 'export const fetch = globalThis.fetch;',
    './credentials': `export const transportCredentials = ${ref}.credentials;
      export const transportAvailable = true;
      export const loadTransportState = async () => JSON.stringify(${ref}.state);
      export const saveTransportState = async () => {};`,
    './client': `export const TransportClient = ${ref}.Client; export class TransportClientError extends Error {}`,
    '../ratchet-lab': `export const labRequest = ${ref}.engine;`,
    './inbox': 'export const grantTransportInbox = async()=>{}; export const revokeTransportInbox = async()=>{}; export const clearCiphertext = async()=>{}; export const receiveTransportCiphertext = async()=>{};',
    './rtc': `export const createPeer = ${ref}.createPeer;`,
    './peer-session': `export const peerSession = ${ref}.peerSession;`,
    './online-renewal': 'export const onlineRenewal=async()=>undefined; export const renewalNeedsConnection=async()=>false;',
    './inbox-events': 'export const notifyCiphertextQueued = ()=>{};',
  });
  const release = transportService.start();
  try {
    await flush(); assert.equal(peers.length, 1);
    await advance(8000); assert.equal(peers.length, 1, 'polling cannot create concurrent contact sessions during ICE');
    peers[0].setup.reject(new Error('ICE disconnected')); await flush();
    await advance(4000); assert.equal(peers.length, 2, 'failed pending session does not prevent a fresh attempt');
    peers[1].setup.resolve(); await flush();
    assert.equal(status.state, 'retry'); assert(!events.includes('stored'));
    await transportService.retry(connection); await flush();
    assert.equal(peers.length, 3, 'explicit retry replaces the broken transfer');
    peers[2].setup.resolve(); await flush();
    assert.equal(status.state, 'sending'); assert(!events.includes('stored'));
    await advance(8000); assert.equal(peers.length, 3, 'pending receipt has exactly one active sender');
    receipt.resolve(); await flush();
    assert.equal(status.state, 'stored');
    await advance(8000);
    assert.equal(resends, 2); assert.equal(events.filter(v => v === 'stored').length, 1);
    assert.equal(maxActive, 1);
    peers[2].close(); await advance(4000);
    assert.equal(peers.length, 3, 'stored delivery is not resent after channel closure');
  } finally { release(); delete globalThis.__transportReconnect; }
  await testServerReuseRecovery({ compile, flush, advance, deferred, packet, contact, getNow: () => now });
  await testPullDiscovery({ compile, flush, advance, deferred, contact, getNow: () => now });
  assert.equal(timers.size, 0, 'retired sessions and stopped service leave no retry/receipt timers behind');

  const swift = await readFile(new URL('../modules/qyveil-ratchet-probe/ios/TransportPeer.swift', import.meta.url), 'utf8');
  assert.match(swift, /newState == \.disconnected \|\| newState == \.failed \|\| newState == \.closed/);
  assert(swift.indexOf('CiphertextInbox.shared.enqueue(raw, token: contact.guard)') < swift.indexOf('dc.sendData(RTCDataBuffer(data: ack'));
  console.log('PASS: ICE teardown, authenticated reconnect, bounded lost-receipt recovery, send exceptions, no premature success, durable lost-ACK deduplication, one active contact sender and no resend after stored. Mock RTC/service faults; native source checks only, NOT real TURN/radio/iPhone evidence.');
} finally {
  Object.assign(globalThis, originals); Date.now = realNow;
}
