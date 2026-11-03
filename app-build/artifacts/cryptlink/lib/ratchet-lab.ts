import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { watchRead } from './reading';
import { capturePreferences } from './capture-preferences';
import { requireMessageCaptureProtection } from './capture-policy';
import { browserLabAvailable, browserRequest, eraseBrowserLab } from './browser-ratchet';
import { renewalActivity } from './renewal-activity';
import { inboxAvailable, enqueueCiphertext, removeCiphertext, clearCiphertext } from './transport/inbox';
import { inboxImporter } from './transport/import-inbox';
import { isImagePacket, parseImagePacket } from './image-attachments/packet';
import { receiveImagePacket, imageMessageIds, removeImages, removeMessageImages } from './image-attachments/store';
export { browserLabAvailable } from './browser-ratchet';

interface LabModule {
  ratchetVersion?: () => number;
  ratchetRequest(request: string): Promise<string>;
  ratchetRead(id: string, receipt: string, english: boolean): Promise<string>;
  messageOptionsVersion?: () => number;
  messageProtectionInspectionVersion?: () => number;
  automaticReadingVersion?: () => number;
  ratchetReadAutomatic?(id: string, receipt: string, english: boolean): Promise<string>;
  ratchetReadProtected?(id: string, receipt: string, english: boolean, password: string): Promise<string>;
  mediaViewVersion?(): number;
  ratchetCancel(): Promise<void>;
  ratchetErase(): Promise<void>;
  labVersion?: () => number;
  labRequest(request: string): Promise<string>;
  labRead(id: string, receipt: string, english: boolean): Promise<string>;
  labCancel(): Promise<void>;
  labErase(): Promise<void>;
}
const nativeLab = Platform.OS === 'ios' ? requireOptionalNativeModule<LabModule>('QyveilRatchetProbe') : null;
export const labAvailable = nativeLab?.labVersion?.() === 2 || browserLabAvailable;
// Version 3 requires freshness anchoring and the key-renewal dispatcher.
export const ratchetAvailable = nativeLab?.ratchetVersion?.() === 3;
// Per-message options need the new bridge method AND version 1; browser dev always allowed.
export const messageOptionsAvailable = browserLabAvailable
  || (ratchetAvailable && nativeLab?.messageOptionsVersion?.() === 1 && typeof nativeLab?.ratchetReadProtected === 'function');
export const mediaViewingAvailable = browserLabAvailable || nativeLab?.mediaViewVersion?.() === 1;
export const useRatchetHome = Platform.OS !== 'web';
export const automaticReadingAvailable = browserLabAvailable ||
  (ratchetAvailable && nativeLab?.automaticReadingVersion?.() === 1 && typeof nativeLab?.ratchetReadAutomatic === 'function');
export interface MessageProtection {
  protection_version: 1;
  one_time: boolean;
  password_protected: boolean;
  tap_required: boolean;
}
export async function labInspect(id: string, receipt: string): Promise<MessageProtection> {
  if (!browserLabAvailable && (!ratchetAvailable || nativeLab?.messageProtectionInspectionVersion?.() !== 1)) {
    throw new Error('New iPhone build required for protection inspection');
  }
  const value = await engineRequest<MessageProtection>({ operation: 'Inspect', id, receipt }, true);
  if (value.protection_version !== 1 || typeof value.one_time !== 'boolean'
      || typeof value.password_protected !== 'boolean' || typeof value.tap_required !== 'boolean'
      || ((value.one_time || value.password_protected) && !value.tap_required)
      || Object.keys(value).some(key => !['protection_version', 'one_time', 'password_protected', 'tap_required'].includes(key))) {
    throw new Error('Unconfirmed message protection');
  }
  return value;
}
export async function labReadAutomatic(id: string, receipt: string, english: boolean, production: boolean) {
  if (!automaticReadingAvailable) throw new Error('New iPhone build required for automatic reading');
  await requireProtectedCapture(id, receipt, production);
  if (browserLabAvailable) return browserRequest({ operation: 'Read', id, receipt, automatic: true }, production);
  if (!production) throw new Error('Automatic reading unavailable in legacy lab');
  return nativeLab!.ratchetReadAutomatic!(id, receipt, english);
}
export interface LabPeer {
  image_messages?: string[];
  removed_messages?: string[];
  history_limit?: number;
  id: string; name?: string; bundle: string; role: 'offer' | 'answer'; confirmed: boolean;
  code: string | null; can_send: boolean; pending: string[]; outbox: string[]; archives: string[];
  recovery_pending?: boolean; recovery_ack?: string | null; recovery_packet?: string | null;
  message_time_support?: 1; message_times?: Record<string, number>;
  /** Permanent local-only Personal Notes room (production core only). */
  personal_notes?: boolean;
}
export const PERSONAL_NOTES_ID = '00000000000000000000000000000000';
export const PERSONAL_NOTES_LIMIT = 100;
export const isPersonalNotes = (p?: Pick<LabPeer, 'id' | 'personal_notes'> | null) => !!p && (p.personal_notes === true || p.id === PERSONAL_NOTES_ID);
const NOTES_FORBIDDEN = new Set(['Retire', 'Rename', 'TransportExport', 'CallExport', 'Resend', 'Import', 'UpdateKeys', 'Offer', 'Answer', 'Confirm']);
const importCiphertext = inboxImporter({ enqueue: enqueueCiphertext, remove: removeCiphertext });
async function engineRequest<T>(request: Record<string, unknown>, production: boolean): Promise<T> {
  let result: T;
  if (browserLabAvailable) {
    if (request.operation === 'Read') throw new Error('Use the explicit read action');
    result = JSON.parse(await browserRequest(request, production)) as T;
  } else {
    if (!(production ? ratchetAvailable : labAvailable)) throw new Error('Neuer iPhone-Build erforderlich / New iPhone build required');
    result = JSON.parse(await (production ? nativeLab!.ratchetRequest(JSON.stringify(request)) : nativeLab!.labRequest(JSON.stringify(request)))) as T;
  }
  const pruned = (result as { pruned_messages?: { id: string; messages: string[] } }).pruned_messages;
  // The message core has already committed. Do not report a failed send if
  // attachment cleanup fails: List retries from the durable replay markers.
  if (pruned) await removeMessageImages(pruned.id, pruned.messages).catch(() => {});
  return result;
}
/** Prepare an opaque packet for the scheduled native outbox only. The normal
 * Resend path stays blocked until dispatch; this never reads message plaintext. */
export async function scheduledTransportPacket(id: string, message: string): Promise<{ packet: string }> {
  const { loadTransportState } = await import('./transport/credentials');
  const { scheduledMessage } = await import('./transport/scheduled-delivery');
  const state = JSON.parse(await loadTransportState());
  const row = scheduledMessage(state, id, message);
  if (!row || row.phase !== 'waiting' || !state.contacts[id]?.enabled
      || row.guard !== state.contacts[id].guard) throw Error('SCHEDULE_NOT_WAITING');
  return engineRequest<{ packet: string }>({ operation: 'Resend', id, message }, true);
}
export async function labRequest<T>(request: Record<string, unknown>, production = false): Promise<T> {
  const notes = request.id === PERSONAL_NOTES_ID;
  if (notes && (!production || NOTES_FORBIDDEN.has(String(request.operation)))) throw new Error('PERSONAL_NOTES_OPERATION_REJECTED');
  if (notes) {
    // Local-only room: never touch transport, inbox or ciphertext queues.
    const result = await engineRequest<T>(request, production);
    if (request.operation === 'DeleteMessage' && typeof request.message === 'string') await removeImages(PERSONAL_NOTES_ID, request.message);
    return result;
  }
  if (production && typeof request.id === 'string' && typeof request.message === 'string') {
    if (request.operation === 'Resend') {
      await (await import('./transport/service')).transportService.assertResendAllowed(request.id, request.message);
    } else if (request.operation === 'DeleteMessage') {
      await (await import('./transport/service')).transportService.beforeDelete(request.id, request.message);
    }
  }
  if (production && request.operation === 'Retire' && typeof request.id === 'string') {
    await (await import('./transport/service')).retireTransport(request.id);
  }
  if (production && request.operation === 'Import' && inboxAvailable) {
    return importCiphertext(request, async value => engineRequest<T>({
      ...value, packet: typeof value.packet === 'string' && isImagePacket(value.packet)
        ? await receiveImagePacket(value.packet) : value.packet,
    }, production));
  }
  if (request.operation === 'Import' && typeof request.packet === 'string' && isImagePacket(request.packet)) {
    request = { ...request, packet: await receiveImagePacket(request.packet) };
  }
  const result = await engineRequest<T>(request, production);
  if (production && request.operation === 'Retire' && typeof request.id === 'string') {
    renewalActivity.forgetAfterErase(request.id);
    await (await import('./contact-avatars')).removeContactAvatar(request.id);
  }
  if (request.operation === 'List') {
    const list = result as unknown as { connections?: LabPeer[] };
    if (list.connections) for (const peer of list.connections) {
      if (peer.removed_messages?.length) await removeMessageImages(peer.id, peer.removed_messages);
      peer.image_messages = await imageMessageIds(peer.id);
    }
  }
  if (request.operation === 'DeleteMessage' && typeof request.id === 'string' && typeof request.message === 'string') {
    await removeImages(request.id, request.message);
  }
  if ((request.operation === 'Retire' || request.operation === 'PanicClear')) {
    await removeImages(request.operation === 'Retire' ? String(request.id) : undefined);
  }
  if (production && request.operation === 'Retire' && typeof request.id === 'string') await clearCiphertext(request.id);
  return result;
}
export async function labRead(id: string, receipt: string, english: boolean, production = false, password?: string) {
  await requireProtectedCapture(id, receipt, production);
  if (browserLabAvailable) return browserRequest({ operation: 'Read', id, receipt, ...(password !== undefined ? { password } : {}) }, production);
  if (!(production ? ratchetAvailable : labAvailable)) throw new Error('Native module unavailable');
  if (!production) {
    if (password !== undefined) throw new Error('Password reads unavailable in the lab');
    return nativeLab!.labRead(id, receipt, english);
  }
  if (messageOptionsAvailable) return nativeLab!.ratchetReadProtected!(id, receipt, english, password ?? '');
  // Old native build: never fall back silently when a password is involved.
  if (password !== undefined) throw new Error('Neuer iPhone-Build erforderlich / New iPhone build required');
  return nativeLab!.ratchetRead(id, receipt, english);
}
async function requireProtectedCapture(id: string, receipt: string, production: boolean) {
  if (!production) return;
  await requireMessageCaptureProtection(capturePreferences.protectedReadsAllowed(), () => labInspect(id, receipt));
}
export async function eraseRatchetLab(production = false) {
  if (production) await (await import('./transport/service')).retireTransport();
  // Reset must never resurrect pre-reset packets after fresh pairing.
  if (production) await clearCiphertext();
  await removeImages();
  await (await import('./contact-avatars')).clearContactAvatars();
  if (browserLabAvailable) {
    const result = await eraseBrowserLab(production);
    if (production) renewalActivity.forgetAfterErase();
    return result;
  }
  if (production ? ratchetAvailable : labAvailable) {
    if (production) { await nativeLab!.ratchetErase(); renewalActivity.forgetAfterErase(); }
    else await nativeLab!.labErase();
  }
}
watchRead(() => {
  if (nativeLab?.labVersion?.() === 2) void nativeLab.labCancel().catch(() => undefined);
  if (ratchetAvailable) void nativeLab!.ratchetCancel().catch(() => undefined);
});

export const MAX_LAB_LINK = 32768;
export function labLink(raw: string, production = false) {
  if (isImagePacket(raw)) throw new Error('Images cannot be shared as links');
  const link = `cryptlink://${production ? 'message?packet' : 'ratchet-lab?test'}=${encodeURIComponent(raw)}`;
  if (link.length > MAX_LAB_LINK) throw new Error('Testpaket zu groß / Test packet too large');
  return link;
}
export function unpackLabInput(value: string, production = false): string {
  if (isImagePacket(value)) { parseImagePacket(value); return value; }
  if (value.length > MAX_LAB_LINK) throw new Error('Testpaket zu groß / Test packet too large');
  const text = value.trim();
  const field = production ? 'packet' : 'test';
  if (text.startsWith('{')) return text;
  const url = new URL(text);
  if (url.protocol !== 'cryptlink:' || url.hostname !== (production ? 'message' : 'ratchet-lab') || (url.pathname && url.pathname !== '/')
    || url.hash || url.username || url.password || url.port || url.searchParams.getAll(field).length !== 1
    || [...url.searchParams.keys()].some(key => key !== field)) {
    throw new Error('Kein gültiger Nachrichtenlink / Not a valid message link');
  }
  return url.searchParams.get(field)!;
}