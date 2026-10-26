import * as Crypto from 'expo-crypto';
import { base64 } from '@scure/base';
import { decryptImage, encryptImage, validateImageManifest, type ImageBinding, type ImageManifest } from './crypto';
import { imageBytes, putImage } from './store';
import { imageFilename } from './filename';
const TAG = 'QYVEIL_IMAGE_V1\n';
export interface PreparedImage { text: string; message: string }
export function isImageMessage(text: string): boolean { return text.startsWith(TAG); }
export async function prepareImage(jpeg: Uint8Array, width: number, height: number, binding: ImageBinding): Promise<PreparedImage> {
  const { manifest, ciphertext } = encryptImage(jpeg, width, height, binding, Crypto.getRandomBytes);
  const text = TAG + JSON.stringify(manifest);
  if (text.length > 700) throw new Error('Image manifest too large');
  await putImage(binding.connection, binding.message, manifest.digest, ciphertext);
  return { text, message: binding.message };
}
export async function readImage(text: string, payload: {
  id: string; connection: string; sender: string; recipient: string; created_at?: number;
}): Promise<{ base64: string; width: number; height: number; name: string }> {
  if (!isImageMessage(text)) throw new Error('Not an image');
  const binding = { connection: payload.connection, message: payload.id, sender: payload.sender, recipient: payload.recipient };
  const m: ImageManifest = validateImageManifest(JSON.parse(text.slice(TAG.length)), binding);
  const ciphertext = await imageBytes(binding.connection, m.digest);
  const plain = decryptImage(ciphertext, m, binding);
  try {
    // Associate the authenticated message id as well as the import receipt so
    // normal Delete/one-time cleanup can find the same encrypted sidecar.
    await putImage(binding.connection, binding.message, m.digest, ciphertext);
    return { base64: base64.encode(plain), width: m.width, height: m.height, name: imageFilename(payload.created_at) };
  } finally { plain.fill(0); ciphertext.fill(0); }
}
