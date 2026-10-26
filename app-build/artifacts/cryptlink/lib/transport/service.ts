import { getRandomBytes } from 'expo-crypto';
import { imageTransferPacket } from '../image-attachments/store';
import { fetch as expoFetch } from 'expo/fetch';
import { transportCredentials, loadTransportState, saveTransportState, transportAvailable } from './credentials';
import { TransportClient } from './client';
import { labRequest } from '../ratchet-lab';
import { grantTransportInbox, receiveTransportCiphertext, clearCiphertext, revokeTransportInbox } from './inbox';
import { createPeer } from './rtc';
import { peerSession } from './peer-session';
import { notifyCiphertextQueued } from './inbox-events';
import { pollRoutes } from './poll-routes';
import { sharedLifetime } from './shared-lifetime';
import { routingSlot, verifiedRoute } from './routing-discovery';
import { PushSetupError } from './setup-errors';
export { PushSetupError } from './setup-errors';
import { sealControl, openControl, encode, packetId } from './secure-channel';
import type { Delivery, ExportedContact, TransportContact, TransportState, ContactRoute } from './model';
import type { TransportSession } from '@workspace/transport-protocol';
import { parseIdentity, parseSession } from '@workspace/transport-protocol';
import { callBus } from '../live-calls/bus';

const engine = <T>(r: Record<string, unknown>) => labRequest<T>(r, true);
const listeners = new Set<() => void>();
const notify = () => { for (const f of listeners) f(); };
let generation = 0, running = false, ticking = false;
export type PushReadiness = 'ready' | 'peer-not-ready' | 'unavailable' | 'checking' | 'local-not-ready';
const readiness = new Map<string, PushReadiness>();
// Transient UI progress, not persisted or interpreted as delivery evidence.
const progress = new Map<string, number>();
const progressKey = (id: string, message: string) => `${id}:${message}`;
const discoveryAt = new Map<string, number>();
let registrationReady = false;
let lock = Promise.resolve();
const sessions = new Map<string, { connection: string; client: TransportClient; close(): void }>();
// Never reuse an old challenge/session after a local failure, even if offline
// cancellation could not reach the server. Bounded by each session's expiry.
const retiredSessions = new Map<string, number>();
function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = lock.then(() => typeof navigator !== 'undefined' && navigator.locks
    ? navigator.locks.request('qyveil-transport-lifecycle-v1', work) : work());
  lock = next.then(() => undefined, () => undefined);
  return next;
}
async function load(): Promise<TransportState> {
  const state = JSON.parse(await loadTransportState()) as TransportState;
  if (!state || !state.contacts || Object.keys(state.contacts).length > 8) throw new Error('Invalid transport state');
  return state;
}
const save = (state: TransportState) => saveTransportState(JSON.stringify(state));
function stop() {
  generation++; running = false;
  for (const session of sessions.values()) { session.close(); session.client.stop(); }
  sessions.clear();
  progress.clear();
}
function origin(input: string): string {
  const u = new URL(input);
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || u.pathname !== '/') throw new Error('HTTPS origin required');
  return u.origin;
}
async function client(c: TransportContact): Promise<TransportClient> {
  const identity = await transportCredentials.current();
  if (!identity || identity.address !== c.local.address) throw new Error('Transport identity unavailable');
  return new TransportClient(c.origin, transportCredentials, identity, expoFetch as unknown as typeof fetch);
}
const delivery = (id: string, message: string, state: Delivery['state']) =>
  engine({ operation: 'TransportDelivery', id, message, state });
const history = (id: string) => engine<Record<string, Delivery>>({ operation: 'TransportDeliveries', id });

async function connect(c: TransportContact, s: TransportSession, api: TransportClient) {
  if (retiredSessions.has(s.id) || sessions.has(s.id) || [...sessions.values()].some(v => v.connection === c.connection)) { api.stop(); return; }
  const mine = generation;
  let closePeer = () => {};
  const entry = { connection: c.connection, client: api, close: () => closePeer() };
  sessions.set(s.id, entry);
  const current = () => running && mine === generation && sessions.get(s.id) === entry;
  const live = () => current() && Date.now() < s.expiresAt;
  const authorized = async () => {
    const current = (await load()).contacts[c.connection];
    if (!live() || !current?.enabled || current.guard !== c.guard) throw new Error('Transport permission revoked');
  };
  try {
    parseSession(s); // It may have expired since the pending/create response.
    const pc = createPeer(s.iceServers);
    closePeer = () => pc.close();
    const peer = await peerSession({
      contact: c, session: s, client: api, pc, random: getRandomBytes, live,
      commit: async packet => {
        await authorized();
        await receiveTransportCiphertext(packet, c.guard);
        notifyCiphertextQueued();
      },
    });
    closePeer = peer.close;
    while (live() && !peer.isClosed()) {
    const statuses = await history(c.connection);
    for (const [message, status] of Object.entries(statuses)) {
      if (!live() || peer.isClosed()) break;
      if (status.state === 'stored') continue;
      await delivery(c.connection, message, 'sending'); notify();
      try {
        const { packet } = await engine<{ packet: string }>({ operation: 'Resend', id: c.connection, message });
        await authorized();
        const key = progressKey(c.connection, message);
        let last = -10;
        await peer.send(await imageTransferPacket(c.connection, message, packet), percent => {
          if (!live() || (percent < 100 && percent - last < 10)) return;
          last = percent; progress.set(key, percent); notify();
        });
        await authorized();
        progress.delete(key);
        await delivery(c.connection, message, 'stored'); notify();
      } catch {
        progress.delete(progressKey(c.connection, message));
        if (current()) { await delivery(c.connection, message, 'retry'); notify(); }
        // A lost receipt must release this session so polling can reconnect.
        throw new Error('Transport requires reconnection');
      }
    }
    // New queued messages can join an already established foreground channel.
    await new Promise(resolve => setTimeout(resolve, 1000));
    }
  } finally {
    for (const key of progress.keys()) if (key.startsWith(`${c.connection}:`)) progress.delete(key);
    retiredSessions.set(s.id, s.expiresAt);
    closePeer(); api.stop();
    if (sessions.get(s.id) === entry) sessions.delete(s.id);
  }
}
const retryAt = new Map<string, number>();
let pollTimer: ReturnType<typeof setInterval> | undefined;
const acquire = sharedLifetime(() => {
  if (!transportAvailable) throw new Error('Transport unavailable; new iPhone build required');
  running = true; void tick();
  pollTimer = setInterval(() => void tick(), 4000);
}, () => {
  clearInterval(pollTimer); pollTimer = undefined; stop();
});
async function tick() {
  if (!running || ticking) return;
  ticking = true; const mine = generation;
  try {
    const state = await load();
    for (const [id, expires] of retiredSessions) if (expires <= Date.now()) retiredSessions.delete(id);
    await pollRoutes(Object.values(state.contacts), async c => {
      if (!running || mine !== generation) return;
      if (c.automatic && Date.now() >= (discoveryAt.get(c.connection) ?? 0)) {
        await synchronizeRoute(c.connection);
        // Reload because discovery may have authenticated the missing peer.
        Object.assign(c, (await load()).contacts[c.connection]);
      }
      if (c.automatic && (!registrationReady || readiness.get(c.connection) !== 'ready')) return;
      if (!c.enabled || !c.remote || [...sessions.values()].some(v => v.client.origin === c.origin && sessions.size >= 2)) return;
      if ([...sessions.values()].some(v => v.connection === c.connection)) return;
      let api: TransportClient | undefined;
      try {
        api = await client(c);
        const pending = await api.pending();
        // The server coalesces createTransfer() onto an existing pending pair.
        // Retiring only locally would reconnect the sender to a session the
        // receiver already refuses. Cancel abandoned sessions before creating
        // another one. Offline/403 races simply retry on the next poll; expiry
        // remains the fallback when cancellation cannot be confirmed.
        for (const old of pending) {
          if (!running || mine !== generation) return;
          if (old.peer === c.remote.address && retiredSessions.has(old.id)) await api.update(old.id, 'cancel');
        }
        let session = pending.find(s => s.peer === c.remote!.address && !sessions.has(s.id) && !retiredSessions.has(s.id));
        const statuses = await history(c.connection);
        const queued = Object.values(statuses).filter(v => v.state !== 'stored');
        if (!session && (queued.length || callBus.wanted(c.connection)) && Date.now() >= (retryAt.get(c.connection) ?? 0)) {
          session = await api.createTransfer(c.remote.address);
          // Also defend against a stale/in-flight create response: a retired
          // ID must never reach peerSession, regardless of pending() contents.
          if (retiredSessions.has(session.id)) {
            await api.update(session.id, 'cancel');
            return;
          }
          const attempts = Math.max(...queued.map(v => v.attempts), 0);
          retryAt.set(c.connection, Date.now() + Math.min(120000, 5000 * 2 ** Math.min(attempts, 5)));
        }
        if (!running || mine !== generation) return;
        if (session) {
          const transferred = api; api = undefined;
          void connect(c, session, transferred).catch(() => { notify(); });
        }
      } finally { api?.stop(); }
    });
  } catch { /* Retry next poll; never assert delivery or expose provider details. */ }
  finally { ticking = false; }
}

async function synchronizeRoute(id: string) {
  return serial(async () => {
    const state = await load(), c = state.contacts[id];
    if (!c?.enabled) throw new PushSetupError('local-not-ready');
    discoveryAt.set(id, Date.now() + 12_000);
    const api = await client(c);
    try {
      const envelope = JSON.parse(c.outbound);
      if (envelope.type !== 'qyveil-routing-v1' || typeof envelope.control !== 'string') throw new Error('Missing route');
      const request = {
        slot: routingSlot(c, false), readSlot: routingSlot(c, true), payload: envelope.control,
        ...(c.remote ? { peer: c.remote.address } : {}),
      };
      let result = await api.exchangeRouting(request);
      if (result.payload) {
        const remote = verifiedRoute(c, result.payload);
        // Server registration is NOT the identity binding: authenticate above
        // before granting the existing, reciprocal device permission.
        if (!c.remote) {
          await api.permission(remote.address, true);
          c.remote = remote; c.receivedRevision = remote.revision;
          await save(state);
          result = await api.exchangeRouting({ ...request, peer: remote.address });
        }
      }
      readiness.set(id, c.remote && result.peerReady ? 'ready' : 'peer-not-ready');
      notify();
      return readiness.get(id)!;
    } catch (error) {
      readiness.set(id, 'unavailable'); notify();
      throw error;
    } finally { api.stop(); }
  });
}

export const transportService = {
  async openCall(id: string) {
    if (!running || !registrationReady) throw Error('Push/P2P is not enabled');
    const c = (await load()).contacts[id];
    if (!c?.enabled || !c.remote || readiness.get(id) !== 'ready') {
      throw Error('The other phone has not enabled Push/P2P');
    }
    callBus.request(id);
    retryAt.delete(id);
    void tick();
  },
  subscribe(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; },
  noteRegistration(ready: boolean) { registrationReady = ready; notify(); },
  start() {
    return acquire();
  },
  async view(id: string) {
    const c = (await load()).contacts[id];
    const deliveries = await history(id);
    for (const [message, item] of Object.entries(deliveries)) {
      const percent = progress.get(progressKey(id, message));
      if (item.state === 'sending' && percent !== undefined) Object.assign(item, { progress: percent });
    }
    const localReady = registrationReady && c?.automatic === true;
    return { origin: c?.origin ?? '', enabled: c?.enabled ?? false,
      routeReady: !!(localReady && c?.enabled && c.remote && (!c.automatic || readiness.get(id) === 'ready')),
      readiness: localReady ? readiness.get(id) ?? 'checking' : 'local-not-ready',
      outbound: c?.outbound ?? '', deliveries };
  },
  /** Called only after global opt-in while the PIN-unlocked app is active. */
  async prepareAutomatic(server: string, live: () => boolean = () => true) {
    const { connections } = await engine<{ connections: { id: string; confirmed: boolean; can_send: boolean }[] }>({ operation: 'List' });
    for (const peer of connections) {
      if (!live()) return;
      if (!peer.confirmed || !peer.can_send) continue;
      const previous = (await load()).contacts[peer.id];
      if (!previous?.enabled) await transportService.enable(peer.id, server);
      if (!live()) return;
      await serial(async () => {
        const state = await load(), c = state.contacts[peer.id];
        if (c?.enabled && c.origin === origin(server) && !c.automatic) {
          c.automatic = true; await save(state);
        }
      });
    }
  },
  async synchronizeAutomatic(live: () => boolean = () => true) {
    for (const c of Object.values((await load()).contacts)) {
      if (!live()) return;
      if (c.enabled && c.automatic && Date.now() >= (discoveryAt.get(c.connection) ?? 0)) {
        try { await synchronizeRoute(c.connection); } catch { /* status is unavailable, NEVER disabled */ }
      }
    }
  },
  enable(id: string, server: string) {
    return serial(async () => {
      const address = origin(server), state = await load(), previous = state.contacts[id];
      if (previous?.enabled) throw new Error('Revoke the existing route before replacing it');
      if (previous?.remote) {
        const old = await client(previous);
        try { await old.permission(previous.remote.address, false); } finally { old.stop(); }
      }
      const exported = await engine<ExportedContact>({ operation: 'TransportExport', id });
      const identity = await transportCredentials.create();
      const revision = (previous?.revision ?? 0) + 1;
      const route: ContactRoute = { origin: address, ...identity, revision, nonce: encode(getRandomBytes(24)) };
      const c: TransportContact = { ...exported, origin: address, enabled: true, revision,
        receivedRevision: previous?.receivedRevision ?? 0, local: route,
        guard: packetId(encode(getRandomBytes(32))), outbound: '' };
      c.outbound = JSON.stringify({ type: 'qyveil-routing-v1', connection: id,
        control: sealControl(c, 'routing', route, getRandomBytes(24)) });
      const api = new TransportClient(address, transportCredentials, identity, expoFetch as unknown as typeof fetch);
      try { await api.register(); } finally { api.stop(); }
      await grantTransportInbox(id, c.guard);
      state.contacts[id] = c; await save(state); notify();
    });
  },
  accept(id: string, raw: string) {
    return serial(async () => {
      if (raw.length > 16000) throw new Error('Routing document too large');
      const state = await load(), c = state.contacts[id], envelope = JSON.parse(raw);
      if (!c?.enabled || envelope.type !== 'qyveil-routing-v1' || envelope.connection !== id) throw new Error('Wrong routing contact');
      const value = openControl(c, 'routing', envelope.control);
      const identity = parseIdentity(value);
      if (packetIdBytes(identity.publicKey) !== identity.address || identity.address === c.local.address
        || value.origin !== c.origin || !Number.isSafeInteger(value.revision)
        || Number(value.revision) <= c.receivedRevision
        || typeof value.nonce !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(value.nonce)) throw new Error('Stale or unbound routing document');
      if (c.remote) throw new Error('Revoke before replacing the peer route');
      c.remote = { ...identity, origin: c.origin, revision: Number(value.revision), nonce: value.nonce };
      c.receivedRevision = c.remote.revision;
      const api = await client(c);
      try { await api.permission(c.remote.address, true); } finally { api.stop(); }
      await save(state); notify(); void tick();
    });
  },
  disable(id: string) {
    const resume = running; stop(); running = resume;
    return serial(async () => {
      const state = await load(), c = state.contacts[id];
      await revokeTransportInbox(id); // preserve already received ciphertext
      if (!c) return;
      c.enabled = false; c.outbound = '';
      await save(state); notify();
      if (c.remote) {
        const api = await client(c);
        try { await api.permission(c.remote.address, false); } finally { api.stop(); }
      }
    });
  },
  async send(id: string, message: string) {
    const c = (await load()).contacts[id];
    if (!running || !c?.enabled || !c.automatic || !registrationReady) throw new PushSetupError('local-not-ready');
    if (c.automatic) {
      let status: PushReadiness;
      try { status = await synchronizeRoute(id); } catch { throw new PushSetupError('unavailable'); }
      if (status !== 'ready') throw new PushSetupError('peer-not-ready');
    } else if (!c.remote) throw new PushSetupError('local-not-ready');
    const current = (await load()).contacts[id];
    if (!running || !current?.enabled || current.guard !== c.guard || (c.automatic && !registrationReady))
      throw new PushSetupError('local-not-ready');
    await delivery(id, message, 'queued'); retryAt.delete(id); notify(); void tick();
  },
  async retry(id: string) {
    if (!running) throw new Error('Transport not running');
    retryAt.delete(id); void tick();
  },
};
import { decode } from './secure-channel';
import { sha256 } from '@noble/hashes/sha2.js';
function packetIdBytes(encoded: string) {
  return Array.from(sha256(decode(encoded)), x => x.toString(16).padStart(2, '0')).join('');
}

/** Called before destructive engine operations. Never requires server success. */
export async function pauseTransportForPanic() {
  stop();
  clearInterval(pollTimer); pollTimer=undefined;
  await serial(async()=>{
    const state=await load();
    for(const contact of Object.values(state.contacts))contact.enabled=false;
    await save(state);
    await clearCiphertext();
    notify();
  });
}

export async function retireTransport(id?: string) {
  if (!transportAvailable) return;
  const resume = running; stop(); running = !!id && resume;
  await serial(async () => {
    const state = await load();
    const contacts = id ? [state.contacts[id]].filter(Boolean) : Object.values(state.contacts);
    await clearCiphertext(id);
    for (const c of contacts) { if (c) { c.enabled = false; c.remote = undefined; c.key = ''; c.outbound = ''; } }
    await save(state);
    if (!id) await transportCredentials.erase();
    notify();
  });
}
