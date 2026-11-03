import { getRandomBytes } from 'expo-crypto';
import { imageTransferPacket } from '../image-attachments/store';
import { fetch as expoFetch } from 'expo/fetch';
import { transportCredentials, loadTransportState, saveTransportState, transportAvailable } from './credentials';
import { TransportClient, TransportClientError } from './client';
import { CallSetupError, callSetupHTTPError } from '../live-calls/setup-errors';
import { labRequest, scheduledTransportPacket } from '../ratchet-lab';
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
import { onlineRenewal, renewalNeedsConnection } from './online-renewal';
import { cancelSchedule, reserveSchedule, releaseSchedule, schedules, scheduledMessage, scheduledMayDispatch } from './scheduled-delivery';
import { setScheduledReminder, removeScheduledReminder } from './background';
import { backgroundScheduledStatus, stageBackgroundScheduled, cancelBackgroundScheduled, forgetBackgroundScheduled } from './background-scheduled';

const engine = <T>(r: Record<string, unknown>) => labRequest<T>(r, true);
const listeners = new Set<() => void>();
const notify = () => { for (const f of listeners) f(); };
let generation = 0, running = false, ticking = false, scheduledUsers = 0;
export type PushReadiness = 'ready' | 'peer-not-ready' | 'unavailable' | 'checking' | 'local-not-ready';
const readiness = new Map<string, PushReadiness>();
// Transient UI progress, not persisted or interpreted as delivery evidence.
const progress = new Map<string, number>();
const progressKey = (id: string, message: string) => `${id}:${message}`;
const discoveryAt = new Map<string, number>();
let registrationReady = false;
let pullEnabled = false;
const automaticReady = () => registrationReady || pullEnabled;
let lock = Promise.resolve();
const sessions = new Map<string, { connection: string; client: TransportClient; close(): void }>();
const pollingClients = new Set<TransportClient>();
const PULL_INTERVAL_MS = 5 * 60 * 1000;
const lastPullAt = new Map<string, number>();
const pulledSessions = new Map<string, TransportSession[]>();
// Never reuse an old challenge/session after a local failure, even if offline
// cancellation could not reach the server. Bounded by each session's expiry.
const retiredSessions = new Map<string, number>();
const retiredContacts = new Map<string, string>();
// A request already accepted before the secure handshake failed is not a new
// inbox discovery. Recover that negotiation without waiting for periodic Pull.
// Never extend this into an idle reconnect loop after an established channel.
const negotiatingRecovery = new Map<string, { guard: string; until: number }>();
function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = lock.then(() => typeof navigator !== 'undefined' && navigator.locks
    ? navigator.locks.request('qyveil-transport-lifecycle-v1', work) : work());
  lock = next.then(() => undefined, () => undefined);
  return next;
}
async function load(): Promise<TransportState> {
  const state = JSON.parse(await loadTransportState()) as TransportState;
  if (!state || !state.contacts || Object.keys(state.contacts).length > 8) throw new Error('Invalid transport state');
  schedules(state);
  return state;
}
const save = (state: TransportState) => saveTransportState(JSON.stringify(state));
function stop() {
  generation++; running = false;
  for (const api of pollingClients) api.stop();
  pollingClients.clear();
  lastPullAt.clear();
  pulledSessions.clear();
  negotiatingRecovery.clear();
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
  let setupStarted = false, established = false;
  let closePeer = () => {};
  const entry = { connection: c.connection, client: api, close: () => closePeer() };
  sessions.set(s.id, entry);
  const current = () => running && mine === generation && sessions.get(s.id) === entry
    && (!c.automatic || automaticReady());
  const live = () => current() && Date.now() < s.expiresAt;
  const authorized = async () => {
    const current = (await load()).contacts[c.connection];
    if (!live() || !current?.enabled || current.guard !== c.guard) throw new Error('Transport permission revoked');
  };
  try {
    parseSession(s); // It may have expired since the pending/create response.
    setupStarted = true;
    const pc = createPeer(s.iceServers);
    closePeer = () => pc.close();
    const peer = await peerSession({
      contact: c, session: s, client: api, pc, random: getRandomBytes, live,
      renewal: await onlineRenewal(c.connection, live, authorized),
      commit: async packet => {
        await authorized();
        await receiveTransportCiphertext(packet, c.guard);
        notifyCiphertextQueued();
      },
    });
    closePeer = peer.close;
    established = true;
    negotiatingRecovery.delete(c.connection);
    while (live() && !peer.isClosed()) {
    const statuses = await history(c.connection);
    for (const [message, status] of Object.entries(statuses)) {
      if (!live() || peer.isClosed()) break;
      if (status.state === 'stored') continue;
      if (!scheduledMayDispatch(scheduledMessage(await load(), c.connection, message), Date.now(), c.guard)) continue;
      await delivery(c.connection, message, 'sending'); notify();
      try {
        const { packet } = await engine<{ packet: string }>({ operation: 'Resend', id: c.connection, message });
        await authorized();
        if (!scheduledMayDispatch(scheduledMessage(await load(), c.connection, message), Date.now(), c.guard))
          throw Error('SCHEDULE_NOT_DUE');
        const key = progressKey(c.connection, message);
        let last = -10;
        await peer.send(await imageTransferPacket(c.connection, message, packet), percent => {
          if (!live() || (percent < 100 && percent - last < 10)) return;
          last = percent; progress.set(key, percent); notify();
        });
        await authorized();
        progress.delete(key);
        await delivery(c.connection, message, 'stored'); notify();
        await forgetBackgroundScheduled(c.connection, message);
        await removeScheduledReminder(message).catch(() => undefined);
      } catch {
        progress.delete(progressKey(c.connection, message));
        if (current()) { await delivery(c.connection, message, 'retry'); notify(); }
        // A lost receipt must release this session so polling can reconnect.
        throw new Error('Transport requires reconnection');
      }
    }
    // New queued messages can join an already established foreground channel.
    peer.renewal?.tick();
    await new Promise(resolve => setTimeout(resolve, 1000));
    }
  } catch (error) {
    if (setupStarted && !established && current()) {
      const previous = negotiatingRecovery.get(c.connection);
      if (!previous || previous.guard !== c.guard) {
        negotiatingRecovery.set(c.connection, { guard: c.guard, until: Date.now() + PULL_INTERVAL_MS });
      }
    }
    throw error;
  } finally {
    for (const key of progress.keys()) if (key.startsWith(`${c.connection}:`)) progress.delete(key);
    retiredSessions.set(s.id, s.expiresAt);
    retiredContacts.set(s.id, c.connection);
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
    if (scheduledUsers > 0) await drainScheduled();
    const state = await load();
    for (const [id, expires] of retiredSessions) if (expires <= Date.now()) {
      retiredSessions.delete(id); retiredContacts.delete(id);
    }
    for (const [id, recovery] of negotiatingRecovery) {
      if (recovery.until <= Date.now() || !state.contacts[id]?.enabled || state.contacts[id].guard !== recovery.guard) {
        negotiatingRecovery.delete(id);
      }
    }
    // One authenticated pull per origin/installation per round, not per
    // contact. No persistent inbox/cursor: the existing expiring session is
    // shared by Push and Pull, and remains pending until completed/cancelled.
    const pulls = new Map<string, Promise<TransportSession[]>>();
    const pendingFor = (c: TransportContact) => {
      if (!pullEnabled) return Promise.resolve([]);
      const key = `${c.origin}:${c.local.address}`;
      let result = pulls.get(key);
      if (!result) {
        const last = lastPullAt.get(key);
        if (last !== undefined && Date.now() - last < PULL_INTERVAL_MS) {
          return Promise.resolve((pulledSessions.get(key) ?? []).filter(s => s.expiresAt > Date.now()));
        }
        // Reserve before awaiting so failures and event-driven ticks cannot
        // cause additional periodic discovery traffic within five minutes.
        lastPullAt.set(key, Date.now());
        result = (async () => {
          const api = await client(c);
          pollingClients.add(api);
          try {
            if (!running || mine !== generation || !pullEnabled) return [];
            const pending = await api.pending();
            if (!running || mine !== generation || !pullEnabled) return [];
            pulledSessions.set(key, pending);
            return pending;
          } finally { pollingClients.delete(api); api.stop(); }
        })();
        pulls.set(key, result);
      }
      return result;
    };
    await pollRoutes(Object.values(state.contacts), async c => {
      if (!running || mine !== generation) return;
      if (!c.enabled) return;
      // Keep the existing local opt-in/registration boundary. A missing
      // remote push token must not be confused with local user consent.
      if (c.automatic && !automaticReady()) return;
      // First-time route discovery is still contact-authenticated. Pull must
      // never invent a remote identity from a server-provided peer address.
      if (!c.remote && c.automatic && Date.now() >= (discoveryAt.get(c.connection) ?? 0)) {
        await synchronizeRoute(c.connection);
        Object.assign(c, (await load()).contacts[c.connection]);
      }
      if (!c.enabled || !c.remote || [...sessions.values()].some(v => v.client.origin === c.origin && sessions.size >= 2)) return;
      if ([...sessions.values()].some(v => v.connection === c.connection)) return;
      // Receiving an already-authorized request must not depend on the remote
      // APNs token or a separate discovery refresh. The server checks reciprocal
      // permission; connect still authenticates the paired contact and guard.
      const pending = await pendingFor(c);
      if (!running || mine !== generation) return;
      let api: TransportClient | undefined;
      try {
        api = await client(c);
        pollingClients.add(api);
        // Cancel sessions we already own independently of periodic Pull.
        // Otherwise Pull being off (or its five-minute cadence) can leave a
        // sender reconnecting forever to the same abandoned server session.
        for (const [id, contact] of retiredContacts) {
          if (contact !== c.connection || !retiredSessions.has(id)) continue;
          if (!running || mine !== generation) return;
          try { await api.update(id, 'cancel'); }
          catch (error) {
            if (!(error instanceof TransportClientError) || ![404, 410].includes(error.status)) throw error;
          }
          retiredContacts.delete(id);
        }
        // Cached discovery rows can still list a successfully cancelled
        // session for five minutes. Do not cancel those rows again: the server
        // may correctly reject a second cancellation and block fresh setup.
        // retiredContacts above is the retryable cancellation queue; keep the
        // separate retiredSessions tombstone until expiry to reject stale IDs.
        let session = pending.find(s => s.peer === c.remote!.address && !sessions.has(s.id) && !retiredSessions.has(s.id));
        if (!session && c.automatic) {
          if (Date.now() >= (discoveryAt.get(c.connection) ?? 0)) {
            await synchronizeRoute(c.connection);
            Object.assign(c, (await load()).contacts[c.connection]);
          }
          if (!automaticReady() || readiness.get(c.connection) !== 'ready') return;
        }
        const statuses = await history(c.connection);
        const queued = Object.values(statuses).filter(v => v.state !== 'stored');
        if (!session && (queued.length || negotiatingRecovery.has(c.connection) || callBus.wanted(c.connection) || await renewalNeedsConnection(c.connection)) && Date.now() >= (retryAt.get(c.connection) ?? 0)) {
          session = await api.createTransfer(c.remote.address);
          const pullKey = `${c.origin}:${c.local.address}`;
          const known = pulledSessions.get(pullKey) ?? [];
          pulledSessions.set(pullKey, [...known.filter(s => s.expiresAt > Date.now() && s.id !== session!.id), session]);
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
        if (c.automatic && !automaticReady()) return;
        if (!c.enabled || !c.remote || [...sessions.values()].some(v => v.connection === c.connection)
          || sessions.size >= 2) return;
        if (session) {
          pollingClients.delete(api);
          const transferred = api; api = undefined;
          void connect(c, session, transferred).catch(() => { notify(); });
        }
      } finally { if (api) { pollingClients.delete(api); api.stop(); } }
    });
  } catch { /* Retry next poll; never assert delivery or expose provider details. */ }
  finally {
    ticking = false;
    // A foreground resume during an aborted old request should pull now,
    // rather than wait for the next interval.
    if (running && mine !== generation) void tick();
  }
}

async function drainScheduled() {
  // Only the unlocked foreground lease can dispatch. Never open/decrypt a
  // message to implement this timer, and never depend on an iOS JS timer.
  const rows = await serial(async () => {
    const state = await load();
    if (!Object.keys(schedules(state)).length) return [];
    await reconcileBackgroundSchedules(state);
    const peers = await engine<{ connections: { id: string; outbox: string[] }[] }>({ operation: 'List' });
    let changed = false;
    for (const [key, row] of Object.entries(schedules(state))) {
      if (!peers.connections.some(p => p.id === row.connection && p.outbox.includes(row.message))) {
        delete state.schedules![key]; changed = true;
        await forgetBackgroundScheduled(row.connection, row.message);
        await removeScheduledReminder(row.message).catch(() => undefined);
      }
      else if (row.phase === 'waiting' && row.backgroundPrepared !== true) {
        try {
          const { packet } = await scheduledTransportPacket(row.connection, row.message);
          const wire = await imageTransferPacket(row.connection, row.message, packet);
          row.backgroundPrepared = await stageBackgroundScheduled(row.connection, row.message, wire, row.notBefore, row.guard);
          changed = true;
        } catch { /* Preserve the committed message and retry preparation later. */ }
      }
    }
    if (changed) { await save(state); notify(); }
    return Object.values(schedules(state));
  });
  for (const row of rows) {
    if (!running || scheduledUsers === 0) return;
    if (row.phase === 'cancelled' || Date.now() < row.notBefore) continue;
    const previous = (await history(row.connection))[row.message];
    if (previous?.state === 'stored' || previous?.state === 'sending') continue;
    try { await transportService.send(row.connection, row.message); }
    catch { /* Keep durable schedule/ciphertext; later foreground ticks retry. */ }
  }
}

async function reconcileBackgroundSchedules(state: TransportState) {
  let changed = false;
  for (const native of await backgroundScheduledStatus()) {
    const row = scheduledMessage(state, native.connection, native.message);
    if (!row || row.guard !== native.guard || state.contacts[native.connection]?.guard !== native.guard) {
      await forgetBackgroundScheduled(native.connection, native.message); continue;
    }
    if (row.phase === 'cancelled') {
      // A cancelled foreground tombstone must never be reactivated.
      await cancelBackgroundScheduled(native.connection, native.message); continue;
    }
    if (native.phase === 'cancelled') { row.phase = 'cancelled'; changed = true; }
    if (native.phase === 'released' || native.phase === 'stored') {
      row.phase = 'released'; changed = true;
    }
    if (native.phase === 'stored') {
      await delivery(native.connection, native.message, 'stored');
      await removeScheduledReminder(native.message).catch(() => undefined);
    }
  }
  if (changed) await save(state);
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
  async openCall(id: string, ring?: {callId: string; mode: 'audio'|'video'; expires: number}) {
    if (!running || !registrationReady) throw new CallSetupError('local');
    const mine = generation;
    // Check the authenticated route now, not just the last background poll.
    // A peer may have enabled Push since the cached not-ready result.
    try { await synchronizeRoute(id); }
    catch (error) {
      if (error instanceof PushSetupError) throw new CallSetupError('local');
      throw new CallSetupError(error instanceof TransportClientError && [401,403].includes(error.status)
        ? 'permission' : 'unavailable');
    }
    if (!running || mine !== generation || !registrationReady) throw new CallSetupError('local');
    const c = (await load()).contacts[id];
    if (!c?.enabled || !c.remote || readiness.get(id) !== 'ready') {
      throw new CallSetupError('peer');
    }
    if (ring) {
      const api = await client(c);
      try { await api.ring(c.remote.address, ring); }
      catch (error) { throw callSetupHTTPError(error instanceof TransportClientError ? error.status : undefined); }
      finally { api.stop(); }
    }
    if (!running || mine !== generation) throw new CallSetupError('local');
    callBus.request(id);
    retryAt.delete(id);
    void tick();
  },
  async endCall(connection: string, id: string) {
    const c = (await load()).contacts[connection];
    if (!c?.enabled || !c.remote) return;
    const api = await client(c);
    try { await api.endCall(id); }
    finally { api.stop(); }
  },
  async watchCall(connection: string, id: string, ended: () => void): Promise<() => void> {
    const c = (await load()).contacts[connection];
    if (!c?.enabled || !c.remote) throw Error('Transport permission revoked');
    const api = await client(c);
    let stopped = false, timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => { stopped = true; clearTimeout(timer); api.stop(); };
    const poll = async () => {
      try {
        const pending = await api.callStatus(id);
        if (stopped) return;
        if (!pending) { stop(); ended(); return; }
      } catch { if (!stopped) { stop(); ended(); } return; }
      if (!stopped) timer = setTimeout(() => void poll(), 2500);
    };
    void poll();
    return stop;
  },
  subscribe(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; },
  noteRegistration(ready: boolean) { registrationReady = ready; notify(); },
  notePull(enabled: boolean) {
    pullEnabled = enabled;
    if (!enabled) for (const api of pollingClients) api.stop();
    notify();
  },
  start(allowScheduled = false) {
    const release = acquire();
    if (allowScheduled) scheduledUsers++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (allowScheduled) scheduledUsers--;
      release();
    };
  },
  async view(id: string) {
    const c = (await load()).contacts[id];
    const deliveries = await history(id);
    for (const [message, item] of Object.entries(deliveries)) {
      const percent = progress.get(progressKey(id, message));
      if (item.state === 'sending' && percent !== undefined) Object.assign(item, { progress: percent });
    }
    const localReady = automaticReady() && c?.automatic === true;
    return { origin: c?.origin ?? '', enabled: c?.enabled ?? false,
      routeReady: !!(localReady && c?.enabled && c.remote && (!c.automatic || readiness.get(id) === 'ready')),
      readiness: localReady ? readiness.get(id) ?? 'checking' : 'local-not-ready',
      outbound: c?.outbound ?? '', deliveries };
  },
  /** Called only after global opt-in while the PIN-unlocked app is active. */
  async prepareAutomatic(server: string, live: () => boolean = () => true) {
    const { connections } = await engine<{ connections: { id: string; confirmed: boolean; can_send: boolean; personal_notes?: boolean }[] }>({ operation: 'List' });
    for (const peer of connections) {
      if (!live()) return;
      if (peer.personal_notes || peer.id === '00000000000000000000000000000000' || !peer.confirmed || !peer.can_send) continue;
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
    if (!running || !c?.enabled || !c.automatic || !automaticReady()) throw new PushSetupError('local-not-ready');
    if (c.automatic) {
      let status: PushReadiness;
      try { status = await synchronizeRoute(id); } catch { throw new PushSetupError('unavailable'); }
      if (status !== 'ready') throw new PushSetupError('peer-not-ready');
    } else if (!c.remote) throw new PushSetupError('local-not-ready');
    const current = (await load()).contacts[id];
    if (!running || !current?.enabled || current.guard !== c.guard || (c.automatic && !automaticReady()))
      throw new PushSetupError('local-not-ready');
    await serial(async () => {
      const state = await load(), current = state.contacts[id];
      if (!running || !current?.enabled || current.guard !== c.guard) throw new PushSetupError('local-not-ready');
      // Quiesce native dispatch and import its durable receipt before a
      // foreground retry can replace "stored" with "queued".
      await reconcileBackgroundSchedules(state);
      const scheduled = scheduledMessage(state, id, message);
      if (scheduled && scheduledUsers === 0) throw Error('SCHEDULE_REQUIRES_UNLOCKED_APP');
      if (scheduled && (await history(id))[message]?.state === 'stored') return;
      releaseSchedule(state, id, message, Date.now());
      // Commit release before queueing. On a crash here the next tick queues
      // the same existing ciphertext; Send is never invoked again.
      if (scheduled) await save(state);
      await delivery(id, message, 'queued');
    });
    retryAt.delete(id); notify(); void tick();
  },
  async schedule(id: string, message: string, notBefore: number, encrypt: () => Promise<unknown>, english = false) {
    const reminder = await serial(async () => {
      if (!running || scheduledUsers === 0) throw Error('SCHEDULE_REQUIRES_UNLOCKED_APP');
      const state = await load();
      reserveSchedule(state, id, message, notBefore, Date.now());
      // Reserve BEFORE encryption. Even an interrupted/ambiguous commit cannot
      // expose the new ciphertext to normal Send/Share actions ahead of time.
      await save(state);
      await encrypt();
      // Stage only existing MLS ciphertext. No Read, PIN or message key crosses
      // into the native six-hour background sender.
      try {
        const { packet } = await scheduledTransportPacket(id, message);
        const wire = await imageTransferPacket(id, message, packet);
        scheduledMessage(state, id, message)!.backgroundPrepared =
          await stageBackgroundScheduled(id, message, wire, notBefore, state.contacts[id].guard);
        await save(state);
      } catch { /* Never report encryption failure or perform a new Send after commit. */ }
      // Encryption has committed. Notification failure is NOT a failed Send:
      // keep the ciphertext and show a separate, retryable reminder warning.
      try {
        await setScheduledReminder(message, notBefore, english);
        scheduledMessage(state, id, message)!.reminder = true;
        await save(state);
        return true;
      } catch { return false; }
    });
    notify();
    return { reminder };
  },
  async retryReminder(id: string, message: string, english = false) {
    await serial(async () => {
      const state = await load(), row = scheduledMessage(state, id, message);
      if (!row || row.phase !== 'waiting') throw Error('SCHEDULE_ALREADY_DISPATCHED');
      await setScheduledReminder(message, row.notBefore, english);
      row.reminder = true; await save(state);
    });
    notify();
  },
  async scheduled(id: string) {
    return serial(async () => {
      const state = await load();
      await reconcileBackgroundSchedules(state);
      return Object.fromEntries(Object.values(schedules(state)).filter(row => row.connection === id).map(row => [row.message, row]));
    });
  },
  async assertResendAllowed(id: string, message: string) {
    if (!transportAvailable) return;
    const state = await load(), row = scheduledMessage(state, id, message);
    if (!scheduledMayDispatch(row, Date.now(), state.contacts[id]?.guard ?? '')) throw Error('SCHEDULE_NOT_RELEASED');
  },
  async cancelScheduled(id: string, message: string) {
    await serial(async () => {
      // Main-actor native cancellation wins before the JS tombstone is saved.
      // A native release already in progress rejects cancellation explicitly.
      await cancelBackgroundScheduled(id, message);
      const state = await load();
      cancelSchedule(state, id, message);
      await save(state);
    });
    notify();
    await removeScheduledReminder(message);
  },
  async beforeDelete(id: string, message: string) {
    if (!transportAvailable) return;
    await serial(async () => {
      const state = await load(), row = scheduledMessage(state, id, message);
      if (!row) return;
      if (row.phase === 'released') return; // Ordinary deletion is not a recall.
      await cancelBackgroundScheduled(id, message);
      cancelSchedule(state, id, message); await save(state);
      await removeScheduledReminder(message);
    });
    notify();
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
    for (const row of Object.values(schedules(state))) await removeScheduledReminder(row.message).catch(() => undefined);
    for (const row of Object.values(schedules(state))) row.phase = 'cancelled';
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
    for (const row of Object.values(schedules(state)).filter(row => !id || row.connection === id))
      await removeScheduledReminder(row.message).catch(() => undefined);
    for (const row of Object.values(schedules(state))) if (!id || row.connection === id) row.phase = 'cancelled';
    const contacts = id ? [state.contacts[id]].filter(Boolean) : Object.values(state.contacts);
    await clearCiphertext(id);
    for (const c of contacts) { if (c) { c.enabled = false; c.remote = undefined; c.key = ''; c.outbound = ''; } }
    await save(state);
    if (!id) await transportCredentials.erase();
    notify();
  });
}
