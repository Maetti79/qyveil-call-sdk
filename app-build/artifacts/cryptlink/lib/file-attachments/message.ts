import * as Crypto from 'expo-crypto';
import { base64 } from '@scure/base';
import { decryptFile, encryptFile, validateFileManifest } from './crypto';
import { imageBytes, putImage } from '../image-attachments/store';
import type { ImageBinding } from '../image-attachments/crypto';
// Keep the attachment namespace: older image-only readers reject this version
// instead of ever presenting an unknown key-bearing manifest as ordinary text.
const TAG = 'QYVEIL_IMAGE_V1\n';
export function isFileMessage(text: string): boolean {
  if (!text.startsWith(TAG)) return false;
  try { return JSON.parse(text.slice(TAG.length)).version === 2; } catch { return false; }
}
export async function prepareFile(bytes: Uint8Array, name: string, binding: ImageBinding, voice = false) {
  const { manifest, ciphertext } = encryptFile(bytes, name, binding, Crypto.getRandomBytes, voice ? 'audio/mp4' : 'application/octet-stream');
  const text = TAG + JSON.stringify(manifest);
  if (text.length > 700) throw new Error('File manifest too large');
  await putImage(binding.connection, binding.message, manifest.digest, ciphertext);
  return { text };
}
export async function readFileMessage(text: string, payload: { id: string; connection: string; sender: string; recipient: string }) {
  const binding = { connection: payload.connection, message: payload.id, sender: payload.sender, recipient: payload.recipient };
  const manifest = validateFileManifest(JSON.parse(text.slice(TAG.length)), binding);
  const cipher = await imageBytes(binding.connection, manifest.digest);
  const plain = decryptFile(cipher, manifest, binding);
  try {
    await putImage(binding.connection, binding.message, manifest.digest, cipher);
    return { name: manifest.name, size: manifest.size, base64: base64.encode(plain), type: manifest.type };
  } finally { plain.fill(0); cipher.fill(0); }
}
