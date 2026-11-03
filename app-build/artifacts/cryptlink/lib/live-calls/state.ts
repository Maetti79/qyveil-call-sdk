import type { AudioDiagnostics } from './audio-diagnostics';
export type CallMode = 'audio' | 'video';
export type CallPhase = 'idle' | 'selecting' | 'connecting' | 'ringing' | 'incoming' | 'securing' | 'active' | 'ended' | 'error';
export type CallState = {
  phase: CallPhase; connection?: string; name?: string; mode?: CallMode;
  error?: string; muted: boolean; camera: boolean; speaker: boolean; startedAt?: number;
  audioDiagnostics?: AudioDiagnostics;
  systemDiagnostic?: string;
};
export type CallPreferences = { audio: boolean; video: boolean };
export const idleCall: CallState = { phase: 'idle', muted: false, camera: false, speaker: false };
