import { Platform } from 'react-native';
import { nativePrivacy } from '../guard';
import { MAX_FILE_BYTES } from '../file-attachments/crypto';

export interface PickedVoice {
  base64: string; name: string; size: number; duration: number; voice: true;
}
export const VOICE_MAX_SECONDS = 300;
export function voiceAvailable(): boolean {
  return Platform.OS === 'ios' && nativePrivacy?.voiceVersion?.() === 1;
}
function requireVoice() {
  if (!voiceAvailable()) throw new Error('Native voice recording requires a new iPhone build');
  return nativePrivacy!;
}
export async function startVoiceRecording(): Promise<void> {
  if (!await requireVoice().startVoiceRecording!()) throw new Error('Microphone permission denied or recording unavailable');
}
export async function voiceRecordingStatus() {
  return requireVoice().voiceRecordingStatus!();
}
export async function stopVoiceRecording(): Promise<PickedVoice> {
  const value = await requireVoice().stopVoiceRecording!();
  if (!Number.isFinite(value.duration) || value.duration <= 0 || value.duration > VOICE_MAX_SECONDS ||
      !Number.isSafeInteger(value.size) || value.size <= 0 || value.size > MAX_FILE_BYTES ||
      value.base64.length > Math.ceil(MAX_FILE_BYTES / 3) * 4) throw new Error('Invalid voice recording');
  return { ...value, voice: true };
}
export async function previewVoiceRecording(): Promise<void> {
  if (!await requireVoice().previewVoiceRecording!()) throw new Error('Voice preview unavailable');
}
export async function stopVoicePreview(): Promise<void> {
  await nativePrivacy?.stopVoicePreview?.();
}
export async function discardVoiceRecording(): Promise<void> {
  await nativePrivacy?.discardVoiceRecording?.();
}
