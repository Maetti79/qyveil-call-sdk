export type CallMode = 'audio' | 'video';
export type CallPhase = 'idle' | 'connecting' | 'ringing' | 'incoming' | 'securing' | 'active' | 'ended' | 'error';
export type CallState = {
  phase: CallPhase; connection?: string; name?: string; mode?: CallMode;
  error?: string; muted: boolean; camera: boolean; speaker: boolean; startedAt?: number;
};
export type CallPreferences = { audio: boolean; video: boolean };
export const idleCall: CallState = { phase: 'idle', muted: false, camera: false, speaker: false };
