/**
 * Classical device ownership on HTTPS/WSS only.
 * This is NOT authentication of the QR-verified MLS contact.
 * Exact UTF-8 body bytes are hashed by the platform crypto implementation.
 */
export const TRANSPORT_PREFIX = '/api/transport/v1';
export const SIGNALING_PATH = `${TRANSPORT_PREFIX}/signaling`;
export const PROOF_DOMAIN = 'QYVEIL-TRANSPORT-HTTP-1';
export const CLOCK_SKEW_MS = 60_000;
export interface TransportProof {
  address: string;
  timestamp: string;
  nonce: string;
  signature: string;
}
export interface DeviceIdentity {
  address: string;
  publicKey: string;
}
export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}
export interface TransportSession {
  id: string;
  peer: string;
  expiresAt: number;
  ttl: number;
  iceServers: IceServer[];
}
export const UUID_PATTERN = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export const ADDRESS_PATTERN = /^[a-f0-9]{64}$/;

/** Validate unpadded canonical base64url, including unused trailing bits. */
export function assertEncoded(value: unknown, bytes: number): asserts value is string {
  if (typeof value !== 'string' || value.length !== Math.ceil(bytes * 4 / 3)
    || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid transport encoding');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const last = alphabet.indexOf(value[value.length - 1]!);
  if ((bytes % 3 === 1 && last % 16 !== 0) || (bytes % 3 === 2 && last % 4 !== 0))
    throw new Error('Noncanonical transport encoding');
}

/** Only this protocol's exact routes can be signed. No query, redirect or alias. */
export function assertRequestTarget(method: string, path: string): void {
  if (/[\u0000-\u0020\u007f]/.test(path)) throw new Error('Invalid transport request target');
  const relative = path.startsWith(TRANSPORT_PREFIX) ? path.slice(TRANSPORT_PREFIX.length) : '';
  const valid = method === 'WSS' ? path === SIGNALING_PATH
    : method === 'PUT' ? ['/devices/push-subscription', '/contacts/permission'].includes(relative)
    : method === 'POST' && (
      ['/devices/register', '/devices/revoke', '/devices/push-test', '/contacts/rendezvous', '/transfers', '/transfers/pending', '/calls'].includes(relative)
      || /^\/transfers\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\/(?:ready|complete|cancel)$/.test(relative)
      || /^\/calls\/[a-f0-9]{32}\/(?:status|end)$/.test(relative));
  if (!valid) throw new Error('Invalid transport request target');
}

export function proofText(method: string, path: string, timestamp: string, nonce: string, digest: string): string {
  assertRequestTarget(method, path);
  if (!/^\d{13}$/.test(timestamp)) throw new Error('Invalid transport timestamp');
  assertEncoded(nonce, 24);
  assertEncoded(digest, 32);
  return [PROOF_DOMAIN, method, path, timestamp, nonce, digest].join('\n');
}

export function proofHeaders(proof: TransportProof): Record<string, string> {
  if (!ADDRESS_PATTERN.test(proof.address)) throw new Error('Invalid device address');
  if (!/^\d{13}$/.test(proof.timestamp)) throw new Error('Invalid transport timestamp');
  assertEncoded(proof.nonce, 24);
  assertEncoded(proof.signature, 64);
  return {
    'x-qyveil-device': proof.address,
    'x-qyveil-time': proof.timestamp,
    'x-qyveil-nonce': proof.nonce,
    'x-qyveil-signature': proof.signature,
  };
}

export function parseIdentity(input: unknown): DeviceIdentity {
  const v = record(input);
  assertEncoded(v.publicKey, 32);
  if (typeof v.address !== 'string' || !ADDRESS_PATTERN.test(v.address))
    throw new Error('Invalid transport identity');
  return { address: v.address, publicKey: v.publicKey };
}
export function record(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid transport response');
  return input as Record<string, unknown>;
}
export function parseSession(input: unknown, now = Date.now()): TransportSession {
  const v = record(input);
  if (typeof v.id !== 'string' || !UUID_PATTERN.test(v.id)
    || typeof v.peer !== 'string' || !ADDRESS_PATTERN.test(v.peer)
    || typeof v.expiresAt !== 'number' || !Number.isSafeInteger(v.expiresAt)
    || v.expiresAt <= now || v.expiresAt > now + 120_000 + CLOCK_SKEW_MS
    || typeof v.ttl !== 'number' || !Number.isInteger(v.ttl) || v.ttl < 0 || v.ttl > 120
    || !Array.isArray(v.iceServers) || v.iceServers.length > 8) throw new Error('Invalid transport session');
  const iceServers = v.iceServers.map(input => {
    const ice = record(input);
    if (!Array.isArray(ice.urls) || ice.urls.length < 1 || ice.urls.length > 8
      || ice.urls.some(u => typeof u !== 'string' || u.length > 512
        || !/^(?:stun|stuns|turn|turns):[^\s/@]+(?:\?transport=(?:udp|tcp))?$/.test(u))
      || (ice.username !== undefined && (typeof ice.username !== 'string' || ice.username.length > 256))
      || (ice.credential !== undefined && (typeof ice.credential !== 'string' || ice.credential.length > 256))
      || ((ice.username === undefined) !== (ice.credential === undefined)))
      throw new Error('Invalid transport ICE configuration');
    if (ice.urls.some(u => /^turns?:/.test(u as string))) {
      // coturn REST usernames bind credentials to the session and installation.
      // The HMAC itself is verified by TURN, never by a client holding no secret.
      const parts = typeof ice.username === 'string' ? ice.username.split(':') : [];
      if (parts.length !== 3 || !/^\d{10}$/.test(parts[0]!)
        || Number(parts[0]) !== Math.floor(Number(v.expiresAt) / 1000)
        || Number(parts[0]) * 1000 <= now || parts[1] !== v.id
        || !ADDRESS_PATTERN.test(parts[2]!)
        || typeof ice.credential !== 'string' || !/^[A-Za-z0-9+/]{27}=$/.test(ice.credential))
        throw new Error('Invalid transport TURN credentials');
    }
    return { urls: ice.urls as string[], ...(ice.username === undefined ? {} : {
      username: ice.username as string, credential: ice.credential as string,
    }) };
  });
  return { id: v.id, peer: v.peer, expiresAt: v.expiresAt, ttl: v.ttl, iceServers };
}
