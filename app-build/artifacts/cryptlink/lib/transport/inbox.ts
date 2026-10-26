import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { enqueueWeb, listWeb, removeWeb, clearWeb, grantWeb, revokeWeb } from './inbox-web';
import type { InboxEntry } from './packet';

interface NativeInbox {
  transportInboxVersion?: () => number;
  inboxGrant(connection: string, token: string): Promise<void>;
  inboxRevoke(connection: string): Promise<void>;
  inboxReceive(packet: string, token: string): Promise<InboxEntry>;
  inboxVersion(): number;
  inboxEnqueue(packet: string): Promise<InboxEntry>;
  inboxList(): Promise<InboxEntry[]>;
  inboxRemove(id: string): Promise<void>;
  inboxClear(connection: string | null): Promise<void>;
}
export async function revokeTransportInbox(connection: string): Promise<void> {
  if (Platform.OS === 'web') return revokeWeb(connection);
  if (native?.transportInboxVersion?.() !== 1) throw new Error('Transport inbox unavailable');
  await native.inboxRevoke(connection);
}
export async function grantTransportInbox(connection: string, token: string): Promise<void> {
  if (Platform.OS === 'web') return grantWeb(connection, token);
  if (native?.transportInboxVersion?.() !== 1) throw new Error('Transport inbox unavailable; new iPhone build required');
  await native.inboxGrant(connection, token);
}
export async function receiveTransportCiphertext(packet: string, token: string): Promise<InboxEntry> {
  if (Platform.OS === 'web') return enqueueWeb(packet, token);
  if (native?.transportInboxVersion?.() !== 1) throw new Error('Transport inbox unavailable; new iPhone build required');
  return native.inboxReceive(packet, token);
}
const native = Platform.OS === 'ios'
  ? requireOptionalNativeModule<NativeInbox>('QyveilTransportInbox') : null;
export const inboxAvailable = Platform.OS === 'web'
  ? typeof indexedDB !== 'undefined' && typeof crypto?.subtle !== 'undefined'
  : native?.inboxVersion?.() === 1;
export async function enqueueCiphertext(packet: string): Promise<InboxEntry> {
  if (!inboxAvailable) throw new Error('Ciphertext inbox unavailable; new iPhone build required');
  return Platform.OS === 'web' ? enqueueWeb(packet) : native!.inboxEnqueue(packet);
}
export async function pendingCiphertext(): Promise<InboxEntry[]> {
  if (!inboxAvailable) return [];
  return Platform.OS === 'web' ? listWeb() : native!.inboxList();
}
export async function removeCiphertext(id: string): Promise<void> {
  if (!inboxAvailable) return;
  return Platform.OS === 'web' ? removeWeb(id) : native!.inboxRemove(id);
}
export async function clearCiphertext(connection?: string): Promise<void> {
  if (!inboxAvailable) return;
  return Platform.OS === 'web' ? clearWeb(connection) : native!.inboxClear(connection ?? null);
}
