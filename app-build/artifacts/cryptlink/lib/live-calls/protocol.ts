import { sha256 } from '@noble/hashes/sha2.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { equalBytes } from '@noble/ciphers/utils.js';
import type { CallMode } from './state';
export const utf8 = (value: string) => new TextEncoder().encode(value);
export const hash = (value: string) => bytesToHex(sha256(utf8(value)));
export type CallSignal = {
  v: 1; id: string; kind: 'offer' | 'answer' | 'confirm' | 'ready' | 'ice' | 'end' | 'reject';
  [key: string]: unknown;
};
export function parseCallSignal(value: unknown, now = Date.now()): CallSignal {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid call signal');
  const v = value as Record<string, unknown>;
  if (v.v !== 1 || typeof v.id !== 'string' || !/^[a-f0-9]{32}$/.test(v.id)) throw Error('Invalid call signal');
  const fields: Record<string, string[]> = {
    offer: ['mode', 'nonce', 'expires', 'sdp'],
    answer: ['nonce', 'sdp', 'epoch', 'proof'],
    confirm: ['proof'], ready: ['proof'], ice: ['candidate'], end: [], reject: ['reason'],
  };
  if (typeof v.kind !== 'string' || !Object.hasOwn(fields, v.kind) ||
      Object.keys(v).sort().join() !== ['v', 'id', 'kind', ...fields[v.kind]].sort().join()) {
    throw Error('Invalid call signal fields');
  }
  if (v.kind === 'offer' || v.kind === 'answer') {
    if (typeof v.nonce !== 'string' || !/^[a-f0-9]{64}$/.test(v.nonce) ||
        typeof v.sdp !== 'string' || v.sdp.length > 7500 ||
        !/^a=fingerprint:sha-256 [0-9A-Fa-f:]+\r?$/m.test(v.sdp)) throw Error('Invalid authenticated call SDP');
  }
  if (v.kind === 'offer' && (!['audio', 'video'].includes(String(v.mode)) ||
      typeof v.expires !== 'number' || !Number.isSafeInteger(v.expires) ||
      v.expires < now || v.expires > now + 150000)) throw Error('Expired call offer');
  if (v.kind === 'answer' && (typeof v.epoch !== 'number' ||
      !Number.isSafeInteger(v.epoch) || v.epoch < 0)) throw Error('Invalid call epoch');
  if (['answer', 'confirm', 'ready'].includes(v.kind) &&
      (typeof v.proof !== 'string' || !/^[a-f0-9]{64}$/.test(v.proof))) throw Error('Missing call key confirmation');
  if (v.kind === 'reject' && !['disabled', 'busy', 'declined', 'unavailable'].includes(String(v.reason))) throw Error('Invalid rejection');
  if (v.kind === 'ice') {
    const c = v.candidate as Record<string, unknown> | undefined;
    if (!c || typeof c !== 'object' || Array.isArray(c) ||
        typeof c.candidate !== 'string' || c.candidate.length > 2048 ||
        typeof c.sdpMid !== 'string' || c.sdpMid.length > 64 ||
        typeof c.sdpMLineIndex !== 'number' || !Number.isInteger(c.sdpMLineIndex) ||
        c.sdpMLineIndex < 0 || c.sdpMLineIndex > 4) throw Error('Invalid call ICE candidate');
  }
  return v as CallSignal;
}
export function callContext(input: {
  connection: string; session: string; caller: string; callee: string; id: string;
  nonceA: string; nonceB: string; mode: CallMode; offer: string; answer: string;
}): string {
  return hash(JSON.stringify(['qyveil-live-call-v1', input.connection, input.session,
    input.caller, input.callee, input.id, input.nonceA, input.nonceB, input.mode,
    hash(input.offer), hash(input.answer)]));
}
export function deriveCallMaterial(root: Uint8Array, context: string) {
  if (root.length !== 32 || !/^[a-f0-9]{64}$/.test(context)) throw Error('Invalid call exporter');
  const salt = hexToBytes(context);
  const tracks: Record<string, string> = {};
  for (const name of ['caller-audio', 'callee-audio', 'caller-video', 'callee-video']) {
    const key = hkdf(sha256, root, salt, utf8(`qyveil-call-track-v1:${name}`), 32);
    try { tracks[name] = bytesToHex(key); } finally { key.fill(0); }
  }
  const confirmation = hkdf(sha256, root, salt, utf8('qyveil-call-confirm-v1'), 32);
  return { tracks, confirmation };
}
export function callProof(key: Uint8Array, context: string, role: 'caller' | 'callee' | 'ready') {
  return bytesToHex(hmac(sha256, key, utf8(`qyveil-call-confirm-v1:${context}:${role}`)));
}
export function verifyCallProof(key: Uint8Array, context: string, role: 'caller' | 'callee' | 'ready', proof: unknown) {
  return typeof proof === 'string' && /^[a-f0-9]{64}$/.test(proof) &&
    equalBytes(hexToBytes(callProof(key, context, role)), hexToBytes(proof));
}
