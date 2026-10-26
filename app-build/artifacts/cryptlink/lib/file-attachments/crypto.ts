import { gcm } from '@noble/ciphers/aes.js';
import { sha384 } from '@noble/hashes/sha2.js';
import { base64urlnopad } from '@scure/base';
import { validateAttachmentBinding, decodeAttachmentField, type ImageBinding } from '../image-attachments/crypto';

export const MAX_FILE_BYTES = 1024 * 1024;
export interface FileManifest extends ImageBinding {
  version: 2; type: 'application/octet-stream' | 'audio/mp4'; name: string; size: number;
  key: string; nonce: string; digest: string;
}
export function safeFileName(value: string): string {
  const cleaned = value.normalize('NFC').replace(/[/\\:\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '_')
    .replace(/^\.+/, '').trim();
  const chars = Array.from(cleaned || 'file');
  return chars.length <= 48 ? chars.join('') : chars.slice(0, 32).join('') + '…' + chars.slice(-15).join('');
}
function aad(m: Omit<FileManifest, 'key' | 'nonce' | 'digest'>) {
  return new TextEncoder().encode(JSON.stringify(['qyveil-file-v1', m.connection, m.message,
    m.sender, m.recipient, m.type, m.name, m.size]));
}
const fields = ['connection','digest','key','message','name','nonce','recipient','sender','size','type','version'].sort().join(',');
export function validateFileManifest(value: unknown, binding: ImageBinding): FileManifest {
  validateAttachmentBinding(binding);
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).sort().join(',') !== fields) throw new Error('Invalid file manifest');
  const m = value as FileManifest;
  if (m.version !== 2 || !['application/octet-stream', 'audio/mp4'].includes(m.type) || typeof m.name !== 'string' ||
      m.name !== safeFileName(m.name) || !Number.isSafeInteger(m.size) || m.size < 0 || m.size > MAX_FILE_BYTES ||
      m.connection !== binding.connection || m.message !== binding.message ||
      m.sender !== binding.sender || m.recipient !== binding.recipient) throw new Error('Invalid file manifest');
  decodeAttachmentField(m.key, 32).fill(0); decodeAttachmentField(m.nonce, 12).fill(0);
  decodeAttachmentField(m.digest, 48).fill(0);
  return m;
}
export function encryptFile(bytes: Uint8Array, name: string, binding: ImageBinding, random: (n: number) => Uint8Array,
  type: FileManifest['type'] = 'application/octet-stream') {
  validateAttachmentBinding(binding);
  if (!['application/octet-stream', 'audio/mp4'].includes(type)) throw new Error('Invalid file type');
  if (bytes.length > MAX_FILE_BYTES) throw new Error('FILE_TOO_LARGE');
  const key = random(32);
  let nonce: Uint8Array | undefined;
  try {
    nonce = random(12);
    if (key.length !== 32 || nonce.length !== 12) throw new Error('Secure randomness unavailable');
    const meta = { ...binding, version: 2 as const, type,
      name: safeFileName(name), size: bytes.length };
    const ciphertext = gcm(key, nonce, aad(meta)).encrypt(bytes);
    return { ciphertext, manifest: { ...meta, key: base64urlnopad.encode(key),
      nonce: base64urlnopad.encode(nonce), digest: base64urlnopad.encode(sha384(ciphertext)) } };
  } finally { key.fill(0); nonce?.fill(0); }
}
export function decryptFile(ciphertext: Uint8Array, value: unknown, binding: ImageBinding): Uint8Array {
  const m = validateFileManifest(value, binding);
  if (ciphertext.length !== m.size + 16 || base64urlnopad.encode(sha384(ciphertext)) !== m.digest) throw new Error('Corrupted file');
  const key = decodeAttachmentField(m.key, 32), nonce = decodeAttachmentField(m.nonce, 12);
  try { return gcm(key, nonce, aad(m)).decrypt(ciphertext); }
  finally { key.fill(0); nonce.fill(0); }
}
