/**
 * Image attachment primitive used by the message attachment pipeline.
 *
 * `manifest` contains the image key: it MUST only be persisted/transmitted
 * inside the existing PIN-protected vault / authenticated MLS application
 * message. Only `ciphertext` belongs on the bulk transport.
 */
import { gcm } from '@noble/ciphers/aes.js';
import { sha384 } from '@noble/hashes/sha2.js';
import { base64urlnopad } from '@scure/base';

export const MAX_IMAGE_BYTES = 1024 * 1024;
export const MAX_IMAGE_EDGE = 1600;
const encode = base64urlnopad.encode;
const decode = base64urlnopad.decode;
export { bindingValid as validateAttachmentBinding, canonical as decodeAttachmentField };

export interface ImageBinding {
  connection: string;
  message: string;
  sender: string;
  recipient: string;
}
export interface ImageManifest extends ImageBinding {
  version: 1;
  type: 'image/jpeg';
  width: number;
  height: number;
  size: number;
  key: string;
  nonce: string;
  digest: string;
}
const fields = ['connection', 'digest', 'height', 'key', 'message', 'nonce', 'recipient',
  'sender', 'size', 'type', 'version', 'width'].sort().join(',');

function bindingValid(b: ImageBinding) {
  if (!/^[a-f0-9]{32}$/.test(b.connection) || !/^[a-f0-9]{32}$/.test(b.message) ||
      !/^[a-f0-9]{96}$/.test(b.sender) || !/^[a-f0-9]{96}$/.test(b.recipient) ||
      b.sender === b.recipient) throw new Error('Invalid image binding');
}
function dimensions(width: number, height: number) {
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0 && n <= MAX_IMAGE_EDGE)) {
    throw new Error('Invalid image dimensions');
  }
}
export function jpegDimensions(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length < 4 || bytes[0] !== 255 || bytes[1] !== 216) throw new Error('Invalid JPEG');
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at++] !== 255) throw new Error('Invalid JPEG marker');
    while (bytes[at] === 255) at++;
    const marker = bytes[at++];
    if (marker === 0xda || marker === 0xd9) break;
    const size = bytes[at] * 256 + bytes[at + 1];
    if (size < 2 || at + size > bytes.length) throw new Error('Invalid JPEG segment');
    if (marker === 0xc0 || marker === 0xc2) {
      if (size < 8) throw new Error('Invalid JPEG dimensions');
      const height = bytes[at + 3] * 256 + bytes[at + 4], width = bytes[at + 5] * 256 + bytes[at + 6];
      dimensions(width, height);
      return { width, height };
    }
    at += size;
  }
  throw new Error('Unsupported JPEG');
}
function aad(m: Omit<ImageManifest, 'key' | 'nonce' | 'digest'>): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(['qyveil-image-v1', m.connection, m.message,
    m.sender, m.recipient, m.type, m.width, m.height, m.size]));
}
function canonical(value: string, bytes: number): Uint8Array {
  if (typeof value !== 'string' || value.length > bytes * 2) throw new Error('Invalid image encoding');
  const result = decode(value);
  if (result.length !== bytes || encode(result) !== value) throw new Error('Invalid image encoding');
  return result;
}
export function validateImageManifest(value: unknown, expected: ImageBinding): ImageManifest {
  bindingValid(expected);
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).sort().join(',') !== fields) throw new Error('Invalid image manifest');
  const m = value as ImageManifest;
  if (m.version !== 1 || m.type !== 'image/jpeg' || m.connection !== expected.connection ||
      m.message !== expected.message || m.sender !== expected.sender || m.recipient !== expected.recipient ||
      !Number.isSafeInteger(m.size) || m.size < 4 || m.size > MAX_IMAGE_BYTES) {
    throw new Error('Image manifest rejected');
  }
  dimensions(m.width, m.height);
  canonical(m.key, 32).fill(0);
  canonical(m.nonce, 12).fill(0);
  canonical(m.digest, 48).fill(0);
  return m;
}

/**
 * The caller must supply an actual CSPRNG and already resized, re-encoded JPEG
 * bytes. This function does not decode images or strip metadata.
 */
export function encryptImage(
  jpeg: Uint8Array, width: number, height: number, binding: ImageBinding,
  random: (length: number) => Uint8Array,
): { manifest: ImageManifest; ciphertext: Uint8Array } {
  bindingValid(binding);
  dimensions(width, height);
  const actual = jpegDimensions(jpeg);
  if (actual.width !== width || actual.height !== height) throw new Error('Image dimensions do not match');
  if (jpeg.length < 4 || jpeg.length > MAX_IMAGE_BYTES ||
      jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[jpeg.length - 2] !== 0xff ||
      jpeg[jpeg.length - 1] !== 0xd9) throw new Error('JPEG attachment rejected');
  const key = random(32);
  let nonce: Uint8Array | undefined;
  try {
    nonce = random(12);
    if (key.length !== 32 || nonce.length !== 12) throw new Error('Secure randomness unavailable');
    const meta = { ...binding, version: 1 as const, type: 'image/jpeg' as const, width, height, size: jpeg.length };
    const ciphertext = gcm(key, nonce, aad(meta)).encrypt(jpeg);
    return {
      manifest: { ...meta, key: encode(key), nonce: encode(nonce), digest: encode(sha384(ciphertext)) },
      ciphertext,
    };
  } finally { key.fill(0); nonce?.fill(0); }
}

/**
 * Call only after authenticating the manifest through MLS and unlocking the
 * vault. Never display a partial/unauthenticated image. Caller owns wiping
 * the returned bytes and releasing the decoded native image on conceal.
 */
export function decryptImage(ciphertext: Uint8Array, value: unknown, expected: ImageBinding): Uint8Array {
  const m = validateImageManifest(value, expected);
  if (ciphertext.length !== m.size + 16 || encode(sha384(ciphertext)) !== m.digest) {
    throw new Error('Incomplete or corrupted image');
  }
  const key = canonical(m.key, 32);
  const nonce = canonical(m.nonce, 12);
  try {
    const plain = gcm(key, nonce, aad(m)).decrypt(ciphertext);
    try {
      const actual = jpegDimensions(plain);
      if (actual.width !== m.width || actual.height !== m.height) throw new Error('Image dimensions do not match');
      return plain;
    } catch (error) { plain.fill(0); throw error; }
  }
  finally { key.fill(0); nonce.fill(0); }
}

/** No upscaling; EXIF orientation must be applied before these dimensions. */
export function resizedImageDimensions(width: number, height: number) {
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error('Invalid source dimensions');
  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
