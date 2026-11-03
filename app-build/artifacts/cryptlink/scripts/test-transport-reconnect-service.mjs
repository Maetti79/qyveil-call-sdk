import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { setTimeout as ioDelay } from 'node:timers/promises';

// Isolated, disposable PostgreSQL only. No DATABASE_URL or project/production
// data is read. The production TransportStore executes its real SQL, including
// pair coalescing, participant authorisation, cancellation and expiry.
export async function testServerReuseRecovery({ compile, flush, advance, deferred, packet, contact, getNow }) {
  const require = createRequire(new URL('../../api-server/package.json', import.meta.url));
  const { Pool } = require('pg');
  const dir = await mkdtemp(join(tmpdir(), 'qyveil-handover-'));
  const data = join(dir, 'db');
  let pool, started = false;
  const releases = [];
  try {
    execFileSync('initdb', ['-D', data, '-U', 'qyveil_test', '-A', 'trust', '--no-locale'], { stdio: 'pipe' });
    // Empty listen_addresses: this test database accepts Unix sockets only.
    execFileSync('pg_ctl', ['-D', data, '-l', join(dir, 'postgres.log'),
      '-o', `-k ${dir} -c listen_addresses=''`, '-w', 'start'], { stdio: 'pipe' });
    started = true;
    pool = new Pool({ host: dir, database: 'postgres', user: 'qyveil_test', max: 3 });
    await pool.query(await readFile(new URL('../../api-server/migrations/001_transport.sql', import.meta.url), 'utf8'));
    const { TransportStore } = await compile('../../api-server/src/transport/store.ts', {
      pg: 'export class Pool {}',
    });
    const store = new TransportStore(pool);
    const a = contact.local.address, b = contact.remote.address;
    await store.register(a, 'fixture-a'); await store.register(b, 'fixture-b');
    await store.permission(a, b, true); await store.permission(b, a, true);
    const wireCache = new Map();
    function wire(row, owner) {
      if (!wireCache.has(row.id)) wireCache.set(row.id, getNow() + 120000);
      return { id: row.id, peer: row.a === owner ? row.b : row.a,
        expiresAt: wireCache.get(row.id), ttl: Math.max(0, Math.floor((wireCache.get(row.id) - getNow()) / 1000)),
        iceServers: [] };
    }
    const first = (await store.create(a, b)).session;
    assert.equal((await store.create(b, a)).session.id, first.id, 'real store coalesces opposite creates');
    const setups = [], slots = new Map(), sent = [], cancellations = [];
    let offlineCancel = false, staleCreate = false;
    const receipt = deferred();
    const retired = new Set();
    const oldWire = wire(first, a);
    function actor(owner, peer) {
      return {
        state: { contacts: { [contact.connection]: {
          ...contact, enabled: true, local: { address: owner }, remote: { address: peer },
        } } },
        credentials: { current: async () => ({ address: owner }) },
        Client: class {
          origin = contact.origin;
          async pending() { return (await store.pending(owner)).map(row => wire(row, owner)); }
          async createTransfer() {
            if (staleCreate && owner === a) { staleCreate = false; return oldWire; }
            return wire((await store.create(owner, peer)).session, owner);
          }
          async update(id, action) {
            assert.equal(action, 'cancel');
            cancellations.push(id);
            if (offlineCancel) throw new Error('offline cancellation');
            await store.update(owner, id, action);
          }
          stop() {}
        },
        async engine(r) {
          if (r.operation === 'TransportDeliveries') return owner === a && !sent.includes('stored')
            ? { message: { state: 'queued', attempts: 0 } } : {};
          if (r.operation === 'TransportDelivery') { sent.push(r.state); return; }
          if (r.operation === 'Resend') return { packet };
          throw new Error('Unexpected operation');
        },
        createPeer() { return { close() {} }; },
        async peerSession({ session }) {
          assert(!retired.has(session.id), 'neither peer may reconnect a retired session');
          const gate = deferred();
          let closed = false;
          const attempt = { owner, session, gate, send: async raw => {
            assert.equal(raw, packet); await receipt.promise;
          }, isClosed: () => closed, close: () => { closed = true; } };
          setups.push(attempt);
          const peers = slots.get(session.id) ?? [];
          peers.push(attempt); slots.set(session.id, peers);
          try { await gate.promise; return attempt; } catch (e) { attempt.close(); throw e; }
        },
      };
    }
    globalThis.__transportServerReuse = { sender: actor(a, b), receiver: actor(b, a) };
    async function service(name) {
      const ref = `globalThis.__transportServerReuse.${name}`;
      return (await compile('../lib/transport/service.ts', {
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
        './inbox': 'export const grantTransportInbox=async()=>{}; export const revokeTransportInbox=async()=>{}; export const clearCiphertext=async()=>{}; export const receiveTransportCiphertext=async()=>{};',
        './rtc': `export const createPeer = ${ref}.createPeer;`,
        './peer-session': `export const peerSession = ${ref}.peerSession;`,
        './online-renewal': 'export const onlineRenewal=async()=>undefined; export const renewalNeedsConnection=async()=>false;',
        './inbox-events': 'export const notifyCiphertextQueued=()=>{};',
      })).transportService;
    }
    const sender = await service('sender'), receiver = await service('receiver');
    // Drain actual socket I/O as well as promise jobs. Virtual timer advancement
    // alone cannot complete PostgreSQL round trips.
    async function until(predicate) {
      for (let i = 0; i < 300; i++) { await ioDelay(1); await flush(); if (predicate()) return; }
      assert.fail(`PostgreSQL/service work did not settle: ${JSON.stringify({
        setups: setups.map(p => ({ owner: p.owner === a ? 'sender' : 'receiver', session: p.session.id })),
        cancellations: cancellations.slice(-8), sent, now: getNow(),
      })}`);
    }
    async function poll() {
      // Known-session recovery runs on the existing worker cadence, not the
      // five-minute discovery cadence (which has a separate regression test).
      await advance(4000); await ioDelay(20); await flush();
    }
    sender.notePull(true); receiver.notePull(true);
    releases.push(sender.start()); releases.push(receiver.start());
    await until(() => setups.length === 2);
    assert(setups.every(p => p.session.id === first.id));
    offlineCancel = true; retired.add(first.id);
    setups.forEach(p => p.gate.reject(new Error('ICE handover')));
    await flush();
    // Independently polling peers both retain the old pending ID server-side.
    await advance(8000);
    await until(() => cancellations.length >= 2);
    assert.equal(setups.length, 2, 'offline cancellation cannot reopen retired ICE session');
    assert.equal((await store.create(a, b)).session.id, first.id, 'server still reuses old pending transfer');
    assert(!sent.includes('stored'));
    // Network recovers. The receiver has no outgoing queue, but still cancels
    // its retired session; sender subsequently gets a genuinely fresh ID.
    offlineCancel = false;
    await store.update(a, first.id, 'cancel');
    await store.update(b, first.id, 'cancel');
    await assert.rejects(() => store.authorise(a, first.id), 'cancelled sessions cannot be used again');
    await assert.rejects(() => store.update('c'.repeat(64), first.id, 'cancel'), 'a third party cannot cancel a session');
    staleCreate = true; // an old in-flight create response must also be refused
    for (let i = 0; i < 6 && setups.length < 4; i++) await poll();
    await until(() => setups.length === 4);
    const second = setups[2].session.id;
    assert.notEqual(second, first.id);
    assert.equal(setups[3].session.id, second, 'receiver polls and joins the new server transfer');
    assert.equal((await store.authorise(a, second)).state, 'pending');
    assert(!sent.includes('stored'));
    // Again lose both peers; cancellation stays offline until expiry. Expiring
    // only the isolated test row models the database's own two-minute clock.
    offlineCancel = true; retired.add(second);
    setups.slice(2).forEach(p => p.gate.reject(new Error('second handover')));
    await flush(); await advance(8000);
    assert.equal(setups.length, 4);
    await pool.query("UPDATE qyveil_transport.sessions SET expires_at=now()-interval '1 second' WHERE id=$1", [second]);
    for (let i = 0; i < 32 && setups.length < 6; i++) await poll();
    await until(() => setups.length === 6);
    const third = setups[4].session.id;
    assert.notEqual(third, second);
    assert.equal(setups[5].session.id, third, 'expiry fallback also reconnects independently polling receiver');
    setups.slice(4).forEach(p => p.gate.resolve());
    await until(() => sent.includes('sending'));
    assert(!sent.includes('stored'), 'fresh transfer creation is not success');
    receipt.resolve();
    await until(() => sent.includes('stored'));
    assert.equal(sent.filter(s => s === 'stored').length, 1);
    await store.update(a, third, 'complete');
    await store.update(b, third, 'cancel');
    assert.equal((await pool.query('SELECT state FROM qyveil_transport.sessions WHERE id=$1', [third])).rows[0].state,
      'complete', 'a late cancellation must not downgrade a completed session');
    console.log('PASS: real TransportStore/PostgreSQL create-or-reuse; two independently polling services; offline cancellation, stale create rejection, server cancellation and expiry fallback before one confirmed delivery.');
  } finally {
    releases.forEach(release => release());
    // Release the service's one-second loop wait before checking timer cleanup.
    await advance(1000); await flush();
    delete globalThis.__transportServerReuse;
    await pool?.end();
    if (started) execFileSync('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop'], { stdio: 'pipe' });
    await rm(dir, { recursive: true, force: true });
  }
}
