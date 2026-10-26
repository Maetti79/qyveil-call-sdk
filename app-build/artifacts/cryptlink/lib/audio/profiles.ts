/** Immutable modem presets, not message-encryption suites. IDs also live in the
 * C adapter; the real-codec test verifies the complete catalog against WASM. */
export const audioProfiles = [
  { id: 0, low: 600, high: 10000, de: 'Vollband', en: 'Full band', band: '0.6–10 kHz' },
  { id: 1, low: 600, high: 6000, de: 'Mittelband', en: 'Medium band', band: '0.6–6 kHz' },
  { id: 2, low: 600, high: 4000, de: 'Schmalband', en: 'Narrow band', band: '0.6–4 kHz' },
] as const;
export type AudioProfileId = 0 | 1 | 2;
export const AUDIO_SAMPLE_RATE = 48000, AUDIO_GAP = 12000;
export interface AudioGeometry { capacity:number; samples:number; low:number; high:number }
export function audioProfile(id:number) {
  const p = audioProfiles.find(p=>p.id===id);
  if (!p) throw Error('Unsupported audio profile');
  return p;
}
export function checkAudioGeometry(id:number,g:AudioGeometry):AudioGeometry {
  const p=audioProfile(id);
  if(!Number.isInteger(g.capacity)||g.capacity<112||g.capacity>8192
    ||!Number.isInteger(g.samples)||g.samples<4800||g.samples>48000*4
    ||g.low!==p.low||g.high!==p.high)throw Error('Audio profile unavailable; update the app or reload the web version');
  return g;
}
export function audioLoopSeconds(frames:number,info:AudioGeometry) {
  return frames*(info.samples+AUDIO_GAP)/AUDIO_SAMPLE_RATE;
}
