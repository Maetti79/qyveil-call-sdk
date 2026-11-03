import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { build } from 'esbuild';
import { randomBytes } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';

async function compile(file, stubs = {}) {
  const result = await build({
    entryPoints: [new URL(file, import.meta.url).pathname],
    bundle: true, write: false, platform: 'node', format: 'esm', logLevel: 'silent',
    plugins: [{ name: 'isolated-expiry-fixtures', setup(b) {
      b.onResolve({ filter: /.*/ }, args => Object.hasOwn(stubs, args.path)
        ? { path: args.path, namespace: 'fixture' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: stubs[args.path], loader: 'js' }));
    } }],
  });
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
}
const { parseSession } = await compile('../../../lib/transport-protocol/src/index.ts');
const { TransportClient } = await compile('../lib/transport/client.ts');
const now = 1_790_000_000_000;
const own = { address: 'a'.repeat(64), publicKey: Buffer.alloc(32, 1).toString('base64url') };
const remote = 'b'.repeat(64);
const id = '00000000-0000-0000-0000-000000000094';
const username = `${Math.floor((now + 120_123) / 1000)}:${id}:${own.address}`;
const credential = Buffer.alloc(20, 2).toString('base64');
const session = { id, peer: remote, expiresAt: now + 120_123, ttl: 120,
  iceServers: [{ urls: ['turn:fixture.invalid:3478'], username, credential }] };
assert.deepEqual(parseSession(session, now), session);
for (const time of [now + 120_000, session.expiresAt, session.expiresAt + 1]) {
  assert.throws(() => parseSession(session, time), /Invalid transport/);
}
for (const ice of [
  { urls: ['turn:fixture.invalid'] },
  { ...session.iceServers[0], username: username.replace(id, '00000000-0000-0000-0000-000000000095') },
  { ...session.iceServers[0], username: username.replace('1790000120', '1790000119') },
  { ...session.iceServers[0], username: username.replace(own.address, 'bad') },
  { ...session.iceServers[0], credential: '' },
  { ...session.iceServers[0], credential: 'credential-canary' },
]) assert.throws(() => parseSession({ ...session, iceServers: [ice] }, now), /Invalid transport/);

// All clocks/timers and identities are process-local; no provider or storage reset.
mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now });
const log = [], original = {};
for (const name of ['log', 'warn', 'error', 'info', 'debug']) {
  original[name] = console[name]; console[name] = (...values) => log.push(values);
}
try {
  let response = { ...session, deliveryConfirmed: false, pushAttempted: true };
  let proofCounter = 0, socketCount = 0;
  const credentials = {
    current: async () => own,
    proof: async () => ({ address: own.address, timestamp: String(Date.now()),
      nonce: Buffer.alloc(24, ++proofCounter).toString('base64url'),
      signature: Buffer.alloc(64, 1).toString('base64url') }),
  };
  const client = new TransportClient('https://fixture.invalid', credentials, own,
    async () => Response.json(response), () => { socketCount++; throw Error('No socket expected'); });
  mock.timers.setTime(session.expiresAt);
  await assert.rejects(client.createTransfer(remote), /Invalid transport/);
  response = { sessions: [session] };
  await assert.rejects(client.pending(), /Invalid transport/, 'delayed push never provides usable expired access');
  await assert.rejects(client.signaling(session, () => {}, () => {}), /Invalid transport/);
  assert.equal(socketCount, 0, 'expired access rejected before socket creation');
  // A later poll is independent of the expired response.
  response = { ...session, id: '00000000-0000-0000-0000-000000000095',
    expiresAt: Date.now() + 120_000, iceServers: [], deliveryConfirmed: false, pushAttempted: false };
  assert.equal((await client.createTransfer(remote)).id, response.id);
  client.stop();

  mock.timers.setTime(now);
  const short = { ...session, expiresAt: now + 1000, ttl: 1, iceServers: [] };
  const crossing = new TransportClient('https://fixture.invalid', {
    ...credentials, current: async () => { mock.timers.setTime(short.expiresAt); return own; },
  }, own, async () => Response.json({}), () => { socketCount++; throw Error('No socket expected'); });
  await assert.rejects(crossing.signaling(short, () => {}, () => {}), /Invalid transport/);
  assert.equal(socketCount, 0, 'expiry during identity lookup is rechecked');
  crossing.stop();

  // Controlled WebSocket with no real network or TURN provider.
  mock.timers.setTime(now);
  let ws, releaseProof, closed = 0;
  const socketFactory = () => (ws = {
    readyState: 1, bufferedAmount: 0, sent: [],
    send(frame) { this.sent.push(JSON.parse(frame)); },
    close() { if (this.readyState === 3) return; this.readyState = 3; closed++; this.onclose?.(); },
    frame(frame) { this.onmessage({ data: JSON.stringify(frame) }); },
  });
  const duringProof = new TransportClient('https://fixture.invalid', {
    ...credentials, proof: () => new Promise(resolve => { releaseProof = resolve; }),
  }, own, async () => Response.json({}), socketFactory);
  const opening = duringProof.signaling(short, () => {}, () => {});
  const rejected = assert.rejects(opening, /signaling closed/);
  await settle();
  ws.frame({ kind: 'challenge', challenge: Buffer.alloc(32, 3).toString('base64url') });
  await settle();
  mock.timers.tick(1000);
  releaseProof(await credentials.proof());
  await settle(); await rejected;
  assert.equal(ws.sent.length, 0, 'no credential proof emitted after expiry');
  assert.equal(closed, 1);
  duringProof.stop();

  mock.timers.setTime(now);
  const duringAuth = new TransportClient('https://fixture.invalid', credentials, own,
    async () => Response.json({}), socketFactory);
  const authOpening = duringAuth.signaling(short, () => {}, () => {});
  const authRejected = assert.rejects(authOpening, /signaling closed/);
  await settle();
  ws.frame({ kind: 'challenge', challenge: Buffer.alloc(32, 3).toString('base64url') });
  await settle();
  assert.equal(ws.sent.length, 1);
  mock.timers.setTime(short.expiresAt); // delayed event before the deadline callback runs
  ws.frame({ kind: 'authenticated' });
  await settle(); await authRejected;
  duringAuth.stop();

  // Run the actual peer-session deadline while RTC negotiation never opens.
  // No browser/ICE implementation is substituted for a claim of device testing.
  mock.timers.setTime(now);
  const { peerSession } = await compile('../lib/transport/peer-session.ts');
  let peerClosed = 0, signalingClosed = 0, committed = 0;
  const connecting = peerSession({
    contact: { connection: 'fixture', local: own, remote: { address: remote },
      key: Buffer.alloc(32, 4).toString('base64url'), epoch: 1, transcript: 'fixture', own: 'alice', peer: 'bob' },
    session: short, random: n => randomBytes(n), live: () => true,
    pc: { close() { peerClosed++; }, iceConnectionState: 'checking', signalingState: 'stable' },
    client: { signaling: async () => ({ send() {}, close() { signalingClosed++; } }), update: async () => {} },
    commit: async () => { committed++; },
  });
  const peerRejected = assert.rejects(connecting, /Transport session closed/);
  await settle();
  mock.timers.tick(1000); await peerRejected;
  assert.equal(peerClosed, 1, 'expiry during RTC setup closes the peer exactly once');
  assert.equal(signalingClosed, 1);
  assert.equal(committed, 0, 'failed negotiation never imports or acknowledges a message');

  await serviceExpiry();
} finally {
  mock.timers.reset();
  for (const [name, fn] of Object.entries(original)) console[name] = fn;
}
assert.deepEqual(log, [], 'expiry, retry and signaling failures emit no plaintext, packet or credential logs');
console.log('PASS: controlled TURN/session expiry, delayed push, async authentication boundaries and service retry preserving ciphertext with one stored delivery; isolated stubs, not native/provider evidence.');

async function settle() { for (let i = 0; i < 100; i++) await Promise.resolve(); }
async function until(predicate) {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.fail('Isolated transport did not reach the expected state');
}

async function serviceExpiry() {
  mock.timers.setTime(now);
  const priorDatabase = globalThis.indexedDB;
  globalThis.indexedDB = new IDBFactory(); // private database universe, not the app's live inbox
  const { enqueueWeb, grantWeb, listWeb } = await compile('../lib/transport/inbox-web.ts');
  const connection = '9'.repeat(32), guard = 'e'.repeat(64);
  await grantWeb(connection, guard);
  const packet = JSON.stringify({ domain: 'qyveil-messages-mls3', version: 3, suite: 82,
    connection, body: Buffer.from('CIPHERTEXT-CANARY').toString('base64url') });
  const contact = { connection, enabled: true, guard,
    origin: 'https://fixture.invalid', local: own, remote: { address: remote } };
  const status = { state: 'queued', attempts: 0 };
  const sent = [], created = [], transitions = [], peers = [];
  let active = { ...session, iceServers: [], expiresAt: now + 1000, ttl: 1 };
  let expireDuringHistory = true, loseReceipt = true, rtcCreated = 0;
  const h = {
    state: { contacts: { [contact.connection]: contact } },
    async engine(r) {
      assert.equal(r.id, contact.connection);
      if (r.operation === 'TransportDeliveries') {
        if (expireDuringHistory) {
          expireDuringHistory = false; mock.timers.setTime(active.expiresAt);
        }
        return { message: { ...status } };
      }
      if (r.operation === 'TransportDelivery') {
        status.state = r.state; if (r.state === 'sending') status.attempts++;
        transitions.push(r.state); return {};
      }
      if (r.operation === 'Resend') { assert.equal(r.message, 'message'); return { packet }; }
      throw Error('Unexpected engine operation');
    },
    Client: class {
      origin = contact.origin;
      stop() {}
      async pending() { return active && active.expiresAt > Date.now() ? [active] : []; }
      async createTransfer(peer) {
        assert.equal(peer, remote);
        if (active && active.expiresAt > Date.now()) return active;
        active = { ...session, id: `00000000-0000-0000-0000-${String(created.length + 1).padStart(12, '0')}`,
          iceServers: [], expiresAt: Date.now() + 2000, ttl: 2 };
        created.push(active); return active;
      }
      async update(sessionId, action) {
        assert.equal(action, 'cancel');
        assert.equal(sessionId, active?.id);
        active = null;
      }
    },
    async peer({ session: s, live }) {
      const peer = { closed: false, close: () => { peer.closed = true; }, isClosed: () => peer.closed, async send(value) {
        assert(live()); sent.push({ session: s.id, packet: value });
        await enqueueWeb(value, guard); // actual durable inbox; lose the first acknowledgement
        if (loseReceipt) {
          loseReceipt = false; mock.timers.setTime(s.expiresAt);
          throw Error('Receipt timed out');
        }
      } };
      peers.push(peer); return peer;
    },
    createPeer() { rtcCreated++; return { close() {} }; },
  };
  globalThis.__qyveilExpiryTest = h;
  const base = 'const h = globalThis.__qyveilExpiryTest;';
  const stubs = {
    'expo-crypto': 'export const getRandomBytes = n => new Uint8Array(n);',
    'expo/fetch': 'export const fetch = () => { throw Error("Network forbidden"); };',
    './credentials': `${base} export const transportAvailable = true;
      export const transportCredentials = { current: async () => Object.values(h.state.contacts)[0].local };
      export const loadTransportState = async () => JSON.stringify(h.state);
      export const saveTransportState = async () => { throw Error("Unexpected state mutation"); };`,
    './client': `${base} export const TransportClient = h.Client; export class TransportClientError extends Error {}`,
    '../ratchet-lab': `${base} export const labRequest = r => h.engine(r);`,
    './peer-session': `${base} export const peerSession = o => h.peer(o);`,
    './online-renewal': 'export const onlineRenewal=async()=>undefined; export const renewalNeedsConnection=async()=>false;',
    './background': 'export const setScheduledReminder=async()=>{};export const removeScheduledReminder=async()=>{};',
    './rtc': `${base} export const createPeer = () => h.createPeer();`,
    './inbox': `export const receiveTransportCiphertext = () => { throw Error("Unexpected receive"); };
      export const grantTransportInbox = () => {}; export const clearCiphertext = () => { throw Error("Clear forbidden"); };
      export const revokeTransportInbox = () => { throw Error("Revoke forbidden"); };`,
    './inbox-events': 'export const notifyCiphertextQueued = () => {};',
    // This fixture exercises text ciphertext and real durable inbox receipts,
    // not native attachment storage (covered by the attachment suites).
    '../image-attachments/store': 'export const imageTransferPacket = async (_connection, _message, packet) => packet;',
  };
  let release;
  try {
    const { transportService } = await compile('../lib/transport/service.ts', stubs);
    release = transportService.start();
    await settle();
    assert.equal(rtcCreated, 0, 'expiry between pending lookup and connect is rejected before RTC construction');
    assert.equal(status.state, 'queued', 'setup expiry preserves the original outbound queue');
    assert.equal((await listWeb()).length, 0);
    await transportService.retry(contact.connection);
    await until(() => loseReceipt === false);
    await settle();
    assert.equal(created.length, 1);
    assert.equal(status.state, 'retry', 'lost receipt at expiry is retryable, never falsely stored or stuck sending');
    const firstRows = await listWeb();
    assert.equal(firstRows.length, 1);
    mock.timers.tick(1000); await settle();
    assert.equal(peers[0].closed, true, 'expired send loop releases its session');
    await transportService.retry(contact.connection); await settle();
    await until(() => status.state === 'stored');
    assert.equal(created.length, 2, 'explicit retry creates fresh session immediately');
    assert.notEqual(created[0].id, created[1].id);
    assert.equal(status.state, 'stored');
    assert.deepEqual(sent.map(s => s.packet), [packet, packet], 'retry reuses ciphertext, never re-encrypts');
    const rows = await listWeb();
    assert.equal(rows.length, 1, 'receipt loss plus fresh session does not create a second stored message');
    assert.equal(rows[0].packet, packet, 'exact ciphertext bytes survive session replacement');
    assert.equal(rows[0].receivedAt, firstRows[0].receivedAt, 'retry preserves first receive time');
    const before = sent.length;
    mock.timers.tick(1000); await settle();
    assert.equal(sent.length, before, 'stored messages are not sent again');
    assert.equal(transitions.filter(s => s === 'stored').length, 1);
  } finally {
    release?.(); delete globalThis.__qyveilExpiryTest; globalThis.indexedDB = priorDatabase;
  }
}
