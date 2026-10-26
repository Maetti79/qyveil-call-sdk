// Isolated synthetic QR qualification only. No MLS, contacts, storage or network.
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { base64urlnopad } from '@scure/base';

export const LIMITS = Object.freeze({
  rawBytes: 65536, chunkBytes: 600, parts: 110, frameChars: 960,
  sessions: 2, reservedBytes: 131072, lifetimeMs: 120000,
});
export type Kind = 'kp' | 'welcome' | 'application' | 'control';
export const FIXTURES = [
  { name: 'kp', label: 'Key package', kind: 'kp', size: 2662 },
  { name: 'welcome', label: 'Welcome', kind: 'welcome', size: 4201 },
  { name: 'short', label: 'Short structured message', kind: 'application', size: 286 },
  { name: 'ascii', label: '1,000 ASCII + metadata', kind: 'application', size: 1374 },
  { name: 'emoji', label: '1,000 emoji + metadata', kind: 'application', size: 5214 },
  { name: 'reply', label: 'Short reply', kind: 'application', size: 222 },
  { name: 'ceiling', label: '64 KiB / 110 parts', kind: 'control', size: 65536 },
] as const;
const kinds = new Set<string>(['kp', 'welcome', 'application', 'control']);
const digestOf = (bytes: Uint8Array) => bytesToHex(sha256(bytes));
function fail(message: string): never { throw new Error(message); }
function decimal(value: string) {
  if (!/^[1-9][0-9]{0,5}$/.test(value)) fail('Invalid integer');
  return Number(value);
}
export function syntheticBytes(size: number): Uint8Array {
  if (!Number.isInteger(size) || size < 1 || size > LIMITS.rawBytes) fail('Invalid size');
  // Public deterministic pattern, deliberately not an MLS object or key.
  return Uint8Array.from({ length: size }, (_, i) => (i * 31 + 17) & 255);
}
interface Part {
  id: string; kind: Kind; digest: string; size: number;
  count: number; index: number; body: Uint8Array;
}
export function parsePart(frame: string): Part {
  if (typeof frame !== 'string' || frame.length > LIMITS.frameChars ||
      !/^[\x21-\x7e]+$/.test(frame)) fail('Invalid or oversized ASCII frame');
  const f = frame.split(':');
  if (f.length !== 10 || f[0] !== 'qvmls' || f[1] !== '1' || f[2] !== '65100')
    fail('Unsupported frame, version or suite');
  const [, , , kind, id, digest] = f;
  if (!kinds.has(kind) || !/^[a-f0-9]{32}$/.test(id) || !/^[a-f0-9]{64}$/.test(digest))
    fail('Invalid frame metadata');
  const size = decimal(f[6]), count = decimal(f[7]), index = decimal(f[8]);
  if (size > LIMITS.rawBytes || count > LIMITS.parts ||
      count !== Math.ceil(size / LIMITS.chunkBytes) || index > count)
    fail('Invalid size, part count or index');
  const expected = index === count ? size - (count - 1) * LIMITS.chunkBytes : LIMITS.chunkBytes;
  const encoded = f[9];
  if (encoded.length !== Math.ceil(expected * 4 / 3) || !/^[A-Za-z0-9_-]+$/.test(encoded))
    fail('Invalid chunk length or alphabet');
  let body: Uint8Array;
  try { body = base64urlnopad.decode(encoded); } catch { return fail('Invalid chunk encoding'); }
  if (body.length !== expected || base64urlnopad.encode(body) !== encoded)
    fail('Noncanonical chunk encoding');
  return { id, kind: kind as Kind, digest, size, count, index, body };
}
export function makeSyntheticTransfer(name: string, id: string) {
  const fixture = FIXTURES.find(f => f.name === name);
  if (!fixture || !/^[a-f0-9]{32}$/.test(id)) fail('Invalid fixture or transfer ID');
  const bytes = syntheticBytes(fixture.size);
  const digest = digestOf(bytes);
  const count = Math.ceil(bytes.length / LIMITS.chunkBytes);
  const header = `qvmls:1:65100:${fixture.kind}:${id}:${digest}:${bytes.length}:${count}`;
  const frames = Array.from({ length: count }, (_, i) =>
    `${header}:${i + 1}:${base64urlnopad.encode(bytes.subarray(i * 600, (i + 1) * 600))}`);
  return { id, kind: fixture.kind as Kind, size: bytes.length, digest, frames };
}
interface Transfer extends Omit<Part, 'index' | 'body'> {
  chunks: Map<number, Uint8Array>; started: number;
}
export interface Progress {
  id: string; kind: Kind; received: number; total: number; missing: number[]; remainingMs: number;
}
export type Accepted =
  | { state: 'incomplete' | 'duplicate'; id: string }
  | { state: 'complete'; id: string; kind: Kind; size: number; digest: string };

export class Receiver {
  private transfers = new Map<string, Transfer>();
  private lastTime = -Infinity;
  constructor(private now = () => performance.now()) {}
  private time() {
    const now = this.now();
    if (!Number.isFinite(now) || now < this.lastTime) {
      this.clear();
      fail('Monotonic clock required; transfers cleared');
    }
    this.lastTime = now;
    for (const [id, transfer] of this.transfers)
      if (now - transfer.started >= LIMITS.lifetimeMs) this.transfers.delete(id);
    return now;
  }
  clear() { this.transfers.clear(); }
  cancel(id: string) { this.transfers.delete(id); }
  status(): Progress[] {
    const now = this.time();
    return [...this.transfers.values()].map(t => ({
      id: t.id, kind: t.kind, received: t.chunks.size, total: t.count,
      missing: Array.from({ length: t.count }, (_, i) => i + 1).filter(i => !t.chunks.has(i)),
      remainingMs: Math.max(0, LIMITS.lifetimeMs - (now - t.started)),
    }));
  }
  usage() {
    this.time();
    const all = [...this.transfers.values()];
    return {
      sessions: all.length, reserved: all.reduce((n, t) => n + t.size, 0),
      buffered: all.reduce((n, t) => n + [...t.chunks.values()].reduce((a, b) => a + b.length, 0), 0),
    };
  }
  accept(frame: string): Accepted {
    const now = this.time();
    const part = parsePart(frame);
    let transfer = this.transfers.get(part.id);
    if (transfer && (transfer.kind !== part.kind || transfer.digest !== part.digest ||
      transfer.size !== part.size || transfer.count !== part.count)) fail('Transfer metadata conflict');
    if (!transfer) {
      const used = this.usage();
      if (used.sessions >= LIMITS.sessions || used.reserved + part.size > LIMITS.reservedBytes)
        fail('Receiver busy; cancel a transfer or wait');
      transfer = { id: part.id, kind: part.kind, digest: part.digest, size: part.size,
        count: part.count, chunks: new Map(), started: now };
      this.transfers.set(part.id, transfer);
    }
    const previous = transfer.chunks.get(part.index);
    if (previous) {
      if (previous.some((b, i) => b !== part.body[i])) {
        this.cancel(part.id);
        fail('Conflicting duplicate; transfer discarded');
      }
      return { state: 'duplicate', id: part.id };
    }
    transfer.chunks.set(part.index, part.body);
    if (transfer.chunks.size !== transfer.count) return { state: 'incomplete', id: part.id };
    this.cancel(part.id);
    const payload = new Uint8Array(transfer.size);
    for (let i = 1; i <= transfer.count; i++) payload.set(transfer.chunks.get(i)!, (i - 1) * 600);
    if (digestOf(payload) !== transfer.digest) fail('Digest mismatch; transfer discarded');
    // This lab accepts ONLY the known public synthetic pattern, never real packets.
    const fixture = FIXTURES.find(f => f.kind === transfer.kind && f.size === payload.length);
    if (!fixture || payload.some((b, i) => b !== ((i * 31 + 17) & 255)))
      fail('Not a recognized synthetic fixture; transfer discarded');
    return { state: 'complete', id: transfer.id, kind: transfer.kind,
      size: transfer.size, digest: transfer.digest };
  }
}

// Owns foreground admission synchronously; late camera callbacks cannot re-open it.
export class LabSession {
  readonly receiver: Receiver;
  sender: ReturnType<typeof makeSyntheticTransfer> | null = null;
  active = false;
  private senderStarted = 0;
  constructor(private now = () => performance.now()) { this.receiver = new Receiver(now); }
  startSender(name: string, id: string) {
    this.reset();
    this.sender = makeSyntheticTransfer(name, id);
    this.senderStarted = this.now();
  }
  senderRemainingMs() {
    if (!this.sender) return 0;
    const elapsed = this.now() - this.senderStarted;
    if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed >= LIMITS.lifetimeMs) {
      this.sender = null;
      return 0;
    }
    return LIMITS.lifetimeMs - elapsed;
  }
  openScanner() { this.reset(); this.active = true; }
  closeScanner() { this.reset(); }
  accept(frame: string) {
    if (!this.active) fail('Scanner closed');
    return this.receiver.accept(frame);
  }
  reset() { this.active = false; this.sender = null; this.receiver.clear(); }
  foregroundLost() { this.reset(); }
}
