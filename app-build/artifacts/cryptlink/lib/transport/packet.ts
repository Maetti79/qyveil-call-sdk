/** Outer-envelope checks only. Authentication remains the MLS engine's job. */
import { isImagePacket, parseImagePacket } from '../image-attachments/packet';
export const INBOX_PACKET_BYTES = 24576;
export const INBOX_TOTAL = 512;
export const INBOX_PER_CONTACT = 128;
export interface InboxEntry {
  id: string;
  connection: string;
  packet: string;
  receivedAt: number;
}
export function inboxPacket(raw: string): { packet: string; connection: string } {
  if (typeof raw === 'string' && isImagePacket(raw)) {
    const image = parseImagePacket(raw);
    return { packet: raw, connection: image.connection };
  }
  if (typeof raw !== 'string' || raw.length > INBOX_PACKET_BYTES) throw new Error('Invalid inbox packet');
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid inbox packet');
  const v = value as Record<string, unknown>;
  if (Object.keys(v).sort().join(',') !== 'body,connection,domain,suite,version'
    || v.domain !== 'qyveil-messages-mls3' || v.version !== 3 || v.suite !== 0x52
    || typeof v.connection !== 'string' || v.connection.length !== 32 || !/^[a-f0-9]{32}$/.test(v.connection)
    || typeof v.body !== 'string' || !v.body.length || v.body.length > 22528 || /[^A-Za-z0-9_-]/.test(v.body)
    || v.body.length % 4 === 1) throw new Error('Invalid inbox packet');
  // Preserve the received bytes, including duplicate JSON keys. Never rewrite
  // malformed input into a different envelope the engine might then accept.
  if (new TextEncoder().encode(raw).length > INBOX_PACKET_BYTES) throw new Error('Inbox packet too large');
  return { packet: raw, connection: v.connection };
}
