import { parseRenewalState, type RenewalState } from './renewal-reservation';

export const RENEW_AFTER_MESSAGES = 64;
export type RenewalWire = { v: 1; kind: 'state'; state: RenewalState } |
  { v: 1; kind: 'apply'; operation: string; receipt: string };
export type RenewalPort = {
  live(): boolean;
  busy(): boolean;
  now(): number;
  randomId(): string;
  state(): Promise<RenewalState>;
  reserve(op: string): Promise<RenewalState>;
  cancel(op: string): Promise<RenewalState>;
  complete(op: string): Promise<RenewalState>;
  hold(op: string): () => void;
  commit(op: string): Promise<void>;
  resend(message: string, op: string): Promise<void>;
  process(receipt: string, op: string): Promise<void>;
  send(value: RenewalWire): void;
  fault(): void;
};
const id = (v: unknown, length: number) => typeof v === 'string' && new RegExp(`^[a-f0-9]{${length}}$`).test(v);
function wire(value: unknown): RenewalWire {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid renewal frame');
  const v = value as Record<string, unknown>;
  const keys = Object.keys(v).sort().join(',');
  if (v.v === 1 && v.kind === 'state' && keys === 'kind,state,v') {
    return { v: 1, kind: 'state', state: parseRenewalState(v.state) };
  }
  if (v.v === 1 && v.kind === 'apply' && keys === 'kind,operation,receipt,v'
      && id(v.operation, 32) && id(v.receipt, 96)) return v as RenewalWire;
  throw Error('Invalid renewal frame');
}
function aligned(a: RenewalState, b: RenewalState) {
  return a.epoch === b.epoch && a.traffic !== null && b.traffic !== null
    && a.traffic.sent === b.traffic.received && b.traffic.sent === a.traffic.received;
}
/** Authenticated, ordered foreground link only. No reset, Read or timeout-based
 * post-commit cancellation. States/payloads are bound to the link by the caller. */
export function renewalCoordinator(port: RenewalPort) {
  let remote: RenewalState | undefined, closed = false, tail = Promise.resolve();
  let ticking = false, receivedFrames = 0;
  let held: { op: string; release(): void } | undefined;
  let preparedAt = 0, lastPacketAt = -Infinity, packets = 0, lastState = '';
  const alive = () => !closed && port.live();
  const check = () => { if (!alive()) throw Error('Renewal paused'); };
  function hold(op: string) {
    if (held?.op === op) return;
    if (held) throw Error('Different renewal is already held');
    held = { op, release: port.hold(op) };
    preparedAt = port.now();
  }
  function release(op: string) {
    if (held?.op === op) { held.release(); held = undefined; }
  }
  function publish(state: RenewalState) {
    check();
    const encoded = JSON.stringify(state);
    if (encoded !== lastState) { port.send({ v: 1, kind: 'state', state }); lastState = encoded; }
  }
  async function finish(op: string, cancel: boolean) {
    check();
    const state = await (cancel ? port.cancel(op) : port.complete(op));
    release(op); check(); publish(state);
  }
  async function step() {
    check();
    const local = await port.state(); check();
    publish(local);
    if (!remote) return;
    if (remote.role === local.role) throw Error('Renewal roles do not match');
    const r = local.reservation, other = remote.reservation;
    if (r) {
      if (port.busy()) return;
      hold(r.operation_id);
      if (local.role === 'initiator' && r.phase === 'prepared') {
        if (remote.last?.operation_id === r.operation_id && remote.last.outcome === 'cancelled') {
          await finish(r.operation_id, true); return;
        }
        if (other?.operation_id === r.operation_id && other.phase === 'prepared' && aligned(local, remote)) {
          if (port.busy()) return;
          await port.commit(r.operation_id); check(); publish(await port.state()); return;
        }
        if (port.now() - preparedAt >= 15000) await finish(r.operation_id, true);
      } else if (local.role === 'receiver' && r.phase === 'prepared') {
        if (!other && remote.last?.operation_id === r.operation_id && remote.last.outcome === 'cancelled') {
          await finish(r.operation_id, true);
        }
      } else if (local.role === 'initiator' && r.phase === 'confirmed') {
        if (!other && remote.last?.operation_id === r.operation_id && remote.last.outcome === 'completed') {
          await finish(r.operation_id, false);
        }
      } else if (local.role === 'receiver' && r.phase === 'committed'
          && other?.operation_id === r.operation_id && other.phase === 'confirmed') {
        await finish(r.operation_id, false);
      } else if (r.phase === 'committed' && port.now() - lastPacketAt >= 5000 && !port.busy()) {
        // Existing bytes only, including after reopening/reconnecting.
        if (++packets > 3) throw Error('Renewal retry budget reached');
        lastPacketAt = port.now();
        const message = local.role === 'initiator' ? r.operation_id : r.ack_id;
        if (!message) throw Error('Renewal packet unavailable');
        await port.resend(message, r.operation_id); check();
      }
      return;
    }
    // Never follow a remote epoch change or a committed peer by resetting.
    if (local.role === 'receiver' && other?.phase === 'prepared' && aligned(local, remote) && !port.busy()) {
      if (local.last?.operation_id === other.operation_id) return;
      hold(other.operation_id);
      try { publish(await port.reserve(other.operation_id)); }
      catch (e) { release(other.operation_id); throw e; }
    } else if (local.role === 'initiator' && !other && aligned(local, remote) && !port.busy()
        && Math.max(local.traffic!.sent, remote.traffic!.sent) >= RENEW_AFTER_MESSAGES) {
      const op = port.randomId(); hold(op);
      try { publish(await port.reserve(op)); }
      catch (e) { release(op); throw e; }
    }
  }
  function queue(work: () => Promise<void>) {
    tail = tail.then(async () => { if (alive()) await work(); }).catch(() => {
      // Keep any durable reservation. A new authenticated link resumes it.
      closed = true; port.fault();
    });
  }
  return {
    tick() {
      if (ticking || closed) return;
      ticking = true;
      queue(async () => { try { await step(); } finally { ticking = false; } });
    },
    receive(value: unknown) {
      if (++receivedFrames > 256) { closed = true; port.fault(); return; }
      queue(async () => {
        const frame = wire(value); check();
        if (frame.kind === 'state') remote = frame.state;
        else {
          const local = await port.state(); check();
          if (local.reservation?.operation_id !== frame.operation) return;
          hold(frame.operation);
          if ((local.role === 'receiver' && local.reservation.phase === 'prepared')
              || (local.role === 'initiator' && local.reservation.phase === 'committed')) {
            await port.process(frame.receipt, frame.operation); check();
          }
        }
        await step();
      });
    },
    close() { closed = true; },
    settled: () => tail,
  };
}
