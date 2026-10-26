import { sha384 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { acceptScannedPairing } from './qr-pairing';
import type { LabPeer } from './ratchet-lab';

const DOMAIN = 'qyveil-messages-mls3';
const PREFIX = 'QVPVERIFY1|';
const HASH_DOMAIN = 'Qyveil nearby pairing bundle fingerprint v1\0';
export const NEARBY_PAIRING_TTL_MS = 120000;
type Role = 'offer' | 'answer';
type Request = <T>(value: Record<string, unknown>) => Promise<T>;
export type StagedNearbyPairing = Readonly<{ kind: Role; connection: string }>;
type Pending = { raw: string; proof: string; mono: number; wall: number };
const pending = new WeakMap<StagedNearbyPairing, Pending>();

function inspect(raw: string) {
  if (!raw || raw.length > 24576 || utf8ToBytes(raw).length > 24576) throw new Error('Invalid pairing bundle size');
  const value = JSON.parse(raw);
  if (!value || value.domain !== DOMAIN || value.version !== 3
    || (value.role !== 'offer' && value.role !== 'answer')
    || typeof value.connection !== 'string' || !/^[a-f0-9]{32}$/.test(value.connection)) {
    throw new Error('Invalid production pairing bundle');
  }
  return { kind: value.role as Role, connection: value.connection as string };
}

/** Display this only for one's OWN engine-produced bundle, never a received packet. */
export function createPairingProof(raw: string): string {
  const { kind, connection } = inspect(raw);
  const hash = bytesToHex(sha384(utf8ToBytes(HASH_DOMAIN + raw)));
  return `${PREFIX}${kind}|${connection}|${hash}`;
}

/** No engine operations, persistence, peer confirmation or plaintext on receipt. */
export function stageNearbyPairing(link: string, kind: Role, id?: string,
  mono = performance.now(), wall = Date.now()): StagedNearbyPairing {
  if (!link || link.length > 32768 || utf8ToBytes(link).length > 32768) throw new Error('Pairing packet too large');
  const url = new URL(link);
  if (url.protocol !== 'cryptlink:' || url.hostname !== 'message' || url.username || url.password
    || url.port || url.hash || (url.pathname !== '' && url.pathname !== '/')
    || [...url.searchParams].length !== 1 || !url.searchParams.has('packet')) throw new Error('Invalid pairing transport');
  const raw = url.searchParams.get('packet')!;
  const info = inspect(raw);
  if (info.kind !== kind || (kind === 'answer' && (!id || info.connection !== id))) throw new Error('Wrong pairing role or connection');
  if (!Number.isFinite(mono) || !Number.isFinite(wall)) throw new Error('Unavailable pairing clock');
  const token = Object.freeze(info);
  pending.set(token, { raw, proof: createPairingProof(raw), mono, wall });
  return token;
}

export function discardNearbyPairing(stage: StagedNearbyPairing | null | undefined) {
  if (stage) pending.delete(stage);
}

/**
 * Call ONLY from the foreground camera callback scanning the other device.
 * The full SHA-384 fingerprint is an out-of-band exact-byte commitment, not
 * a short numeric SAS or a replacement for MLS signature/transcript checks.
 */
export async function verifyNearbyPairing(stage: StagedNearbyPairing, scanned: string, request: Request,
  mono = performance.now(), wall = Date.now()): Promise<LabPeer> {
  const entry = pending.get(stage);
  if (!entry) throw new Error('Pairing packet expired or already consumed');
  const age = mono - entry.mono, wallAge = wall - entry.wall;
  if (!Number.isFinite(age) || !Number.isFinite(wallAge) || age < 0 || wallAge < 0
    || age >= NEARBY_PAIRING_TTL_MS || wallAge >= NEARBY_PAIRING_TTL_MS) {
    pending.delete(stage);
    throw new Error('Pairing packet expired');
  }
  if (scanned !== entry.proof) throw new Error('Pairing verification QR does not match');
  // Single use even if Join/Answer/Confirm fails; never replay partial mutations.
  pending.delete(stage);
  return acceptScannedPairing({
    raw: entry.raw, kind: stage.kind, id: stage.kind === 'answer' ? stage.connection : undefined, production: true,
  }, request);
}
