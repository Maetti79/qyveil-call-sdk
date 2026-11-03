import { sha384 } from '@noble/hashes/sha2.js';
import { hmac } from '@noble/hashes/hmac.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { gcm } from '@noble/ciphers/aes.js';

// EXPERIMENTAL CLASSICAL AUTHENTICATION, NOT THE QYVEIL MLS ENGINE.
// The X25519 placeholder MUST NOT be described as a PQ handshake or used for
// qualified PQ authentication. Experimental contact use binds the actual MLS
// exchange below; it does not turn this X25519 experiment into a PQ proof.
export const TAN_ALPHABET = '0123456789ABCDEFGHJKLMNPRTUVWXY';
export type Role = 'a' | 'b';
export type Reveal = { publicKey: string; nonce: string };
const DOMAIN = 'qyveil-rendezvous-prototype-1';
const encode = (...values: string[]) => utf8ToBytes(JSON.stringify([DOMAIN, ...values]));
const digest = (...values: string[]) => bytesToHex(sha384(encode(...values)));
function isHex(value: unknown, n: number): value is string {
  return typeof value === 'string' && value.length === n && /^[a-f0-9]+$/.test(value);
}
export function validReveal(value: unknown): value is Reveal {
  const v = value as Reveal | null;
  return !!v && isHex(v.publicKey, 64) && isHex(v.nonce, 64);
}
export function commitment(id: string, role: Role, reveal: Reveal) {
  if (!isHex(id, 32) || !validReveal(reveal)) throw new Error('Invalid prototype commitment');
  return digest('commit', id, role, reveal.publicKey, reveal.nonce);
}
export class PrototypeVerification {
  readonly reveal: Reveal;
  private privateKey: Uint8Array;
  private secret?: Uint8Array;
  private transcript = '';
  private baseTranscript = '';
  private pairingContext = '';
  private sealed?: string;
  private peer: Reveal | null = null;
  private destroyed = false;
  constructor(readonly id: string, readonly role: Role, privateBytes: Uint8Array, nonce: Uint8Array) {
    if (!isHex(id, 32) || privateBytes.length !== 32 || nonce.length !== 32) throw new Error('Invalid prototype randomness');
    this.privateKey = privateBytes.slice();
    this.reveal = { publicKey: bytesToHex(x25519.getPublicKey(this.privateKey)), nonce: bytesToHex(nonce) };
  }
  get commitment() { this.live(); return commitment(this.id, this.role, this.reveal); }
  accept(other: Reveal, otherCommitment: string) {
    this.live();
    const otherRole = this.role === 'a' ? 'b' : 'a';
    if (!validReveal(other) || commitment(this.id, otherRole, other) !== otherCommitment) throw new Error('Prototype commitment mismatch');
    if (this.peer) {
      if (this.peer.publicKey !== other.publicKey || this.peer.nonce !== other.nonce) throw new Error('Prototype transcript changed');
      return;
    }
    if (other.publicKey === this.reveal.publicKey) throw new Error('Reflected prototype key');
    const a = this.role === 'a' ? this.reveal : other, b = this.role === 'b' ? this.reveal : other;
    this.transcript = digest('transcript', this.id, a.publicKey, a.nonce, b.publicKey, b.nonce);
    this.baseTranscript = this.transcript;
    this.secret = x25519.getSharedSecret(this.privateKey, hexToBytes(other.publicKey));
    this.privateKey.fill(0);
    this.peer = { ...other };
  }
  sealPayload(raw: string, nonce: Uint8Array) {
    this.ready();
    if (this.sealed || nonce.length !== 12 || utf8ToBytes(raw).length > 24576) throw new Error('Invalid pairing payload');
    const key = hmac(sha384, this.secret!, encode('payload-key', this.baseTranscript)).slice(0, 32);
    const plain = utf8ToBytes(raw);
    try {
      const encrypted = gcm(key, nonce, encode('payload', this.baseTranscript, this.role)).encrypt(plain);
      this.sealed = bytesToHex(nonce) + bytesToHex(encrypted);
      return this.sealed;
    } finally { key.fill(0); plain.fill(0); }
  }
  openPayload(value: string) {
    this.ready();
    if (!/^[a-f0-9]+$/.test(value) || value.length < 56 || value.length > 50000 || value.length % 2) throw new Error('Invalid pairing payload');
    const key = hmac(sha384, this.secret!, encode('payload-key', this.baseTranscript)).slice(0, 32);
    let plain: Uint8Array | undefined;
    try {
      const bytes = hexToBytes(value);
      plain = gcm(key, bytes.slice(0, 12), encode('payload', this.baseTranscript, this.role === 'a' ? 'b' : 'a')).decrypt(bytes.slice(12));
      return new TextDecoder('utf-8', { fatal: true }).decode(plain);
    } finally { key.fill(0); plain?.fill(0); }
  }
  bindPairing(offer: string, answer: string, engineCode: string) {
    this.ready();
    if (offer.length > 24576 || answer.length > 24576 || !/^(?:[a-f0-9]{4}-){23}[a-f0-9]{4}$/.test(engineCode)) throw new Error('Invalid MLS context');
    const context = digest('MLS-context', offer, answer, engineCode);
    if (this.pairingContext && this.pairingContext !== context) throw new Error('MLS context changed');
    this.pairingContext = context;
    this.transcript = digest('MLS-authentication', this.baseTranscript, context);
  }
  tan(role: Role) {
    this.ready();
    // Rejection sampling avoids modulo bias for the user's 31-symbol alphabet.
    let out = '', counter = 0;
    while (out.length < 8) {
      const bytes = hmac(sha384, this.secret!, encode('tan', this.transcript, role, String(counter++)));
      for (const byte of bytes) if (byte < 248 && out.length < 8) out += TAN_ALPHABET[byte % 31];
      bytes.fill(0);
    }
    return out;
  }
  confirmation(role: Role) {
    this.ready();
    return bytesToHex(hmac(sha384, this.secret!, encode('confirmed', this.transcript, role)));
  }
  checkConfirmation(value: string, role: Role) {
    const expected = this.confirmation(role);
    if (!isHex(value, 96)) return false;
    let diff = 0;
    for (let i = 0; i < 96; i++) diff |= value.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0;
  }
  destroy() {
    this.destroyed = true; this.privateKey.fill(0); this.secret?.fill(0);
    this.secret = undefined; this.peer = null; this.transcript = ''; this.baseTranscript = ''; this.pairingContext = ''; this.sealed = undefined;
  }
  private live() { if (this.destroyed) throw new Error('Prototype secrets destroyed'); }
  private ready() { this.live(); if (!this.secret || !this.peer) throw new Error('Prototype exchange incomplete'); }
}
