import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { decode, openControl } from './secure-channel';
import { parseIdentity } from '@workspace/transport-protocol';
import type { ContactRoute, ExportedContact, TransportContact } from './model';

/** Domain-separated, directional, unguessable setup capabilities. Not MLS keys. */
export function routingSlot(c: ExportedContact, incoming: boolean): string {
  const key = decode(c.key);
  try {
    const context = JSON.stringify(['qyveil-routing-discovery-v1', c.connection, c.epoch,
      c.transcript, incoming ? c.peer : c.own, incoming ? c.own : c.peer]);
    return Array.from(hkdf(sha256, key, new TextEncoder().encode('qyveil-routing-discovery-v1'),
      new TextEncoder().encode(context), 32),
      byte => byte.toString(16).padStart(2, '0')).join('');
  } finally { key.fill(0); }
}

/** Same contact/epoch/direction AEAD as the previously manual exchange. */
export function verifiedRoute(c: TransportContact, payload: string): ContactRoute {
  const value = openControl(c, 'routing', payload);
  const identity = parseIdentity(value);
  const address = Array.from(sha256(decode(identity.publicKey)), byte => byte.toString(16).padStart(2, '0')).join('');
  if (address !== identity.address || identity.address === c.local.address || value.origin !== c.origin
    || !Number.isSafeInteger(value.revision) || Number(value.revision) < 1
    || typeof value.nonce !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(value.nonce)) {
    throw new Error('Unbound routing document');
  }
  const route = { ...identity, origin: c.origin, revision: Number(value.revision), nonce: value.nonce };
  if (c.remote) {
    // An established binding cannot be silently replaced, even by a fresh
    // server response. Explicit retirement/re-pairing remains necessary.
    if (route.address !== c.remote.address || route.publicKey !== c.remote.publicKey
      || route.origin !== c.remote.origin || route.revision !== c.remote.revision || route.nonce !== c.remote.nonce) {
      throw new Error('Established routing binding changed');
    }
  } else if (route.revision <= c.receivedRevision) throw new Error('Stale routing document');
  return route;
}
