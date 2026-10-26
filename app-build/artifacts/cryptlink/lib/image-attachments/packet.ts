import { base64urlnopad } from '@scure/base';
import { sha384 } from '@noble/hashes/sha2.js';
import { MAX_IMAGE_BYTES } from './crypto';

export const IMAGE_PACKET_LIMIT = 1450000;
export const IMAGE_KIND = 'qyveil-image-v1';
export interface ImagePacket {
  kind: typeof IMAGE_KIND; connection: string; packet: string; digest: string; image: string;
}
export function isImagePacket(raw: string): boolean {
  // A cheap bound first; authentication is still performed by MLS and AES.
  return raw.length <= IMAGE_PACKET_LIMIT && raw.includes(`"${IMAGE_KIND}"`);
}
export function parseImagePacket(raw: string): ImagePacket {
  if (raw.length > IMAGE_PACKET_LIMIT) throw new Error('Image packet too large');
  const v = JSON.parse(raw) as ImagePacket;
  if (!v || Object.keys(v).sort().join(',') !== 'connection,digest,image,kind,packet' ||
      v.kind !== IMAGE_KIND || typeof v.packet !== 'string' || v.packet.length > 24576 ||
      !/^[a-f0-9]{32}$/.test(v.connection) || typeof v.image !== 'string' ||
      v.image.length > Math.ceil((MAX_IMAGE_BYTES + 16) * 4 / 3)) throw new Error('Invalid image packet');
  const inner = JSON.parse(v.packet);
  if (Object.keys(inner).sort().join(',') !== 'body,connection,domain,suite,version' ||
      inner.domain !== 'qyveil-messages-mls3' || inner.version !== 3 || inner.suite !== 0x52 ||
      inner.connection !== v.connection || typeof inner.body !== 'string' ||
      !/^[A-Za-z0-9_-]{1,22528}$/.test(inner.body)) throw new Error('Invalid image MLS envelope');
  const bytes = base64urlnopad.decode(v.image);
  if (bytes.length < 16 || bytes.length > MAX_IMAGE_BYTES + 16 ||
      base64urlnopad.encode(bytes) !== v.image || base64urlnopad.encode(sha384(bytes)) !== v.digest) {
    throw new Error('Invalid image ciphertext');
  }
  return v;
}
export function wrapImage(packet: string, image: string, digest: string): string {
  const raw = JSON.stringify({ kind: IMAGE_KIND, connection: JSON.parse(packet).connection, packet, digest, image });
  parseImagePacket(raw);
  return raw;
}
