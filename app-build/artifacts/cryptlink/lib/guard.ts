import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { hideRead, watchRead } from './reading';

export interface ProtectedGrant { payload: string; token: string }
interface GuardModule {
  available(): boolean;
  seal(payload: string, id: string): Promise<string>;
  remove(id: string): Promise<void>;
  clearKeys(): Promise<void>;
  authenticate(record: string): Promise<ProtectedGrant>;
  present(token: string, text: string): Promise<boolean>;
  grantValid(token: string, messageID: string): Promise<boolean>;
  discard(token: string): Promise<void>;
  lockAll(): Promise<void>;
  hideVisible(): Promise<void>;
}
export const nativeGuard = Platform.OS === 'web' ? null : requireOptionalNativeModule<GuardModule>('CryptLinkGuard');
export const guardUnavailable = 'Strenge Lesesperre benötigt einen neuen nativen Development Build mit CryptLinkGuard. Browser und Expo Go geben keine Nachrichten frei.';
export function requireGuard(): GuardModule {
  if (!nativeGuard) throw new Error(guardUnavailable);
  return nativeGuard;
}
export async function lockMessages() { hideRead(); if (nativeGuard) await nativeGuard.lockAll(); }

interface PrivacyModule {
  voiceVersion?(): number;
  inlineVoiceVersion?(): number;
  mapPreviewVersion?(): number;
  getMapPreview?(): Promise<boolean>;
  setMapPreview?(enabled: boolean): Promise<boolean>;
  startVoiceRecording?(): Promise<boolean>;
  voiceRecordingStatus?(): Promise<{ seconds: number; recording: boolean; playing: boolean }>;
  stopVoiceRecording?(): Promise<{ base64: string; name: string; size: number; duration: number }>;
  previewVoiceRecording?(): Promise<boolean>;
  stopVoicePreview?(): Promise<void>;
  discardVoiceRecording?(): Promise<void>;
  playVoice?(id: string, closeLabel: string, incoming?: boolean): Promise<boolean>;
  mediaViewVersion?(): number;
  walletChatReadingVersion?(): number;
  fileViewVersion?(): number;
  openFile?(id: string, closeLabel: string): Promise<boolean>;
  armMedia?(id: string, connection: string, receipt: string): Promise<boolean>;
  fileReadingVersion?(): number;
  pickFile?(): Promise<{ base64: string; name: string; size: number } | null>;
  exportFile?(id: string): Promise<boolean>;
  zoomImage?(id: string, closeLabel: string): Promise<boolean>;
  imageReadingVersion?(): number;
  imageFilenameVersion?(): number;
  prepareImage?(uri: string): Promise<{ base64: string; width: number; height: number }>;
  openMap?(id: string): Promise<boolean>;
  measureContentHeight?(id: string): Promise<number>;
  copyText?(id: string): Promise<void>;
  parallelReadingVersion?: () => number;
  prepareParallel?(id: string): Promise<string>;
  showParallel?(token: string, text: string, seconds: number, body: string, copyLabel: string): Promise<boolean>;
  hideOne?(id: string): Promise<void>;
  ready(): Promise<boolean>;
  prepare(id: string): Promise<string>;
  show(token: string, text: string, seconds: number): Promise<boolean>;
  showCopyable?(token: string, text: string, seconds: number, body: string, copyLabel: string): Promise<boolean>;
  hide(): Promise<void>;
}
export const nativePrivacy = Platform.OS === 'web' ? null : requireOptionalNativeModule<PrivacyModule>('CryptLinkPrivacy');
export const parallelPrivacyAvailable = Platform.OS === 'web' || nativePrivacy?.parallelReadingVersion?.() === 1;
const privacyUnavailable = 'Nativer Leseschutz nicht verfügbar. Bitte einen neuen iPhone-Build mit CryptLinkPrivacy installieren. Kein unsicherer Ersatzmodus.';
let privacyFailure = false;
export async function requirePrivacy() {
  if (Platform.OS === 'web') return;
  if (!nativePrivacy || privacyFailure) throw new Error(privacyUnavailable);
  try {
    if (!await nativePrivacy.ready()) throw new Error(privacyUnavailable);
  } catch { privacyFailure = true; throw new Error(privacyUnavailable); }
}
// Navigation, PIN locking, deletion and explicit hiding share the same revocation.
watchRead(() => {
  if (nativePrivacy) void nativePrivacy.hide().catch(() => { privacyFailure = true; });
});