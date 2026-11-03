export type AudioDiagnostics = {
  sent: number; received: number; samples: number; micLevel: number; remoteLevel: number;
  inputAvailable: boolean; audioEnabled: boolean; volume: number;
  micLevelAvailable: boolean; remoteLevelAvailable: boolean;
  playoutAvailable: boolean; playing: boolean; recording: boolean;
  route: 'speaker' | 'receiver' | 'external' | 'none';
};

// Accept only the small native allowlist, never raw WebRTC stats or device IDs.
export function parseAudioDiagnostics(value: Record<string, unknown>): AudioDiagnostics | undefined {
  const count = (key: string) => typeof value[key] === 'number' &&
    Number.isSafeInteger(value[key]) && (value[key] as number) >= 0;
  const level = (key: string) => typeof value[key] === 'number' &&
    Number.isFinite(value[key]) && (value[key] as number) >= 0 && (value[key] as number) <= 1;
  if (!['sent', 'received', 'samples'].every(count) ||
      !['micLevel', 'remoteLevel', 'volume'].every(level) ||
      typeof value.inputAvailable !== 'boolean' || typeof value.audioEnabled !== 'boolean' ||
      typeof value.micLevelAvailable !== 'boolean' || typeof value.remoteLevelAvailable !== 'boolean' ||
      !['playoutAvailable', 'playing', 'recording'].every(key =>
        value[key] === undefined || typeof value[key] === 'boolean') ||
      !['speaker', 'receiver', 'external', 'none'].includes(value.route as string)) return undefined;
  return {
    sent: value.sent as number, received: value.received as number, samples: value.samples as number,
    micLevel: value.micLevel as number, remoteLevel: value.remoteLevel as number,
    volume: value.volume as number, inputAvailable: value.inputAvailable,
    audioEnabled: value.audioEnabled, route: value.route as AudioDiagnostics['route'],
    micLevelAvailable: value.micLevelAvailable, remoteLevelAvailable: value.remoteLevelAvailable,
    // An older native bridge has no ADM status: never infer "running" from RTP.
    playoutAvailable: value.playoutAvailable === true,
    playing: value.playoutAvailable === true && value.playing === true,
    recording: value.playoutAvailable === true && value.recording === true,
  };
}
