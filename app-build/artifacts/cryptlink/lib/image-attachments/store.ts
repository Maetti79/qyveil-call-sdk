/**
 * Only ciphertext and non-secret routing references live here. The per-image
 * key exists only inside the normal encrypted MLS message/vault.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { base64urlnopad } from '@scure/base';
import { sha384 } from '@noble/hashes/sha2.js';
import { parseImagePacket, wrapImage } from './packet';
const PREFIX = 'qyveil.image.v1:';
const INDEX = PREFIX + 'index';
type Entry = { digest: string; connection: string; messages: string[]; size: number };
let tail: Promise<unknown> = Promise.resolve();
function serial<T>(op: () => Promise<T>): Promise<T> {
  const next = tail.then(op, op); tail = next.catch(() => undefined); return next;
}
async function entries(): Promise<Entry[]> { return JSON.parse(await AsyncStorage.getItem(INDEX) ?? '[]'); }
export function putImage(connection: string, message: string, digest: string, bytes: Uint8Array): Promise<void> {
  return serial(async () => {
    if (!/^[a-f0-9]{32}$/.test(connection) || !/^[a-f0-9]{32}$/.test(message) ||
        base64urlnopad.encode(sha384(bytes)) !== digest || bytes.length > 1048592) throw new Error('Invalid image storage');
    const rows = await entries();
    const existing = rows.find(x => x.digest === digest && x.connection === connection);
    if (!existing && (rows.length >= 32 || rows.reduce((n, x) => n + x.size, 0) + bytes.length > 24 * 1024 * 1024)) {
      throw new Error('Image storage full; delete old images');
    }
    // Cipher first, reference second: a failed write never produces a dangling
    // reference that would allow a successfully encrypted message to lose its image.
    await AsyncStorage.setItem(PREFIX + digest, base64urlnopad.encode(bytes));
    if (existing) { if (!existing.messages.includes(message)) existing.messages.push(message); }
    else rows.push({ connection, digest, messages: [message], size: bytes.length });
    await AsyncStorage.setItem(INDEX, JSON.stringify(rows));
  });
}
export async function imageForMessage(connection: string, message: string): Promise<boolean> {
  await tail;
  return (await entries()).some(x => x.connection === connection && x.messages.includes(message));
}
export async function imageMessageIds(connection: string): Promise<string[]> {
  await tail;
  return (await entries()).filter(x => x.connection === connection).flatMap(x => x.messages);
}
export async function imageBytes(connection: string, digest: string): Promise<Uint8Array> {
  await tail;
  if (!(await entries()).some(x => x.connection === connection && x.digest === digest)) throw new Error('Image missing');
  const raw = await AsyncStorage.getItem(PREFIX + digest);
  if (!raw) throw new Error('Image missing');
  const bytes = base64urlnopad.decode(raw);
  if (base64urlnopad.encode(sha384(bytes)) !== digest) throw new Error('Image storage corrupted');
  return bytes;
}
export async function imageTransferPacket(connection: string, message: string, packet: string): Promise<string> {
  await tail;
  const row = (await entries()).find(x => x.connection === connection && x.messages.includes(message));
  if (!row) return packet;
  return wrapImage(packet, base64urlnopad.encode(await imageBytes(connection, row.digest)), row.digest);
}
export async function receiveImagePacket(raw: string): Promise<string> {
  const value = parseImagePacket(raw);
  const receipt = Array.from(sha384(new TextEncoder().encode(value.packet)), b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
  await putImage(value.connection, receipt, value.digest, base64urlnopad.decode(value.image));
  return value.packet;
}
export function removeImages(connection?: string, message?: string): Promise<void> {
  return serial(async () => {
    const rows = await entries();
    const removed = rows.filter(x => (!connection || x.connection === connection) && (!message || x.messages.includes(message)));
    const keep = rows.filter(x => !removed.includes(x));
    await AsyncStorage.setItem(INDEX, JSON.stringify(keep));
    const digests = removed.map(x => x.digest).filter(d => !keep.some(x => x.digest === d));
    if (digests.length) await AsyncStorage.multiRemove(digests.map(d => PREFIX + d));
  });
}
/** Remove only references explicitly retired by the durable message core.
 * Never sweep unknown entries: a concurrent sender may still be preparing one.
 */
export function removeMessageImages(connection: string, messages: string[]): Promise<void> {
  return serial(async () => {
    const ids = new Set(messages.map(id => id.slice(0, 32)));
    if (!ids.size) return;
    const rows = await entries();
    const keep = rows.flatMap(row => {
      if (row.connection !== connection) return [row];
      const references = row.messages.filter(id => !ids.has(id));
      return references.length ? [{ ...row, messages: references }] : [];
    });
    if (JSON.stringify(keep) === JSON.stringify(rows)) return;
    const digests = rows.filter(row => !keep.some(saved => saved.digest === row.digest)).map(row => PREFIX + row.digest);
    // Keep retired references until byte deletion succeeds, so a failed remove
    // or interrupted cleanup remains discoverable and retryable on the next List.
    if (digests.length) await AsyncStorage.multiRemove([...new Set(digests)]);
    await AsyncStorage.setItem(INDEX, JSON.stringify(keep));
  });
}
