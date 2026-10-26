import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { base64urlnopad } from '@scure/base';
import type { ExportedContact } from './model';
export const encode = (b: Uint8Array) => base64urlnopad.encode(b);
export function decode(s: string): Uint8Array {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]+$/.test(s)) throw new Error('Invalid encoded transport data');
  const b = base64urlnopad.decode(s);
  if (encode(b) !== s) throw new Error('Noncanonical transport data');
  return b;
}
export const packetId = (s: string) => Array.from(sha256(new TextEncoder().encode(s)), x => x.toString(16).padStart(2, '0')).join('');
function aad(c: ExportedContact, purpose: string, incoming: boolean): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(['qyveil-transport-v1', c.connection, c.epoch,
    c.transcript, incoming ? c.peer : c.own, incoming ? c.own : c.peer, purpose]));
}
export function sealControl(c: ExportedContact, purpose: string, value: unknown, nonce: Uint8Array): string {
  if (nonce.length !== 24) throw new Error('Secure nonce required');
  const key = decode(c.key);
  try {
    const plain = new TextEncoder().encode(JSON.stringify(value));
    if (plain.length > 9000) throw new Error('Transport control too large');
    const cipher = xchacha20poly1305(key, nonce, aad(c, purpose, false)).encrypt(plain);
    plain.fill(0);
    return encode(new Uint8Array([...nonce, ...cipher]));
  } finally { key.fill(0); }
}
export function openControl(c: ExportedContact, purpose: string, encoded: string): Record<string, unknown> {
  if (encoded.length > 14000) throw new Error('Transport control too large');
  const bytes = decode(encoded), key = decode(c.key);
  if (bytes.length < 41) throw new Error('Invalid encrypted control');
  try {
    const plain = xchacha20poly1305(key, bytes.subarray(0, 24), aad(c, purpose, true)).decrypt(bytes.subarray(24));
    try {
      const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain));
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid control');
      return value;
    } finally { plain.fill(0); }
  } finally { key.fill(0); }
}
