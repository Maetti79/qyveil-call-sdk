/** Browser-only helpers: bounded peak buckets from decoded audio. No storage, no network. */
export const WAVEFORM_BUCKETS = 64;

export function peakBuckets(channels: ArrayLike<number>[], buckets = WAVEFORM_BUCKETS): number[] {
  const n = Math.max(1, Math.min(128, Number.isFinite(buckets) ? Math.floor(buckets) : WAVEFORM_BUCKETS));
  const len = channels.reduce((m, ch) => Math.max(m, ch.length), 0);
  if (!len) return [];
  const peaks = new Array<number>(n).fill(0);
  for (let b = 0; b < n; b++) {
    const from = Math.floor((b * len) / n), to = Math.max(from + 1, Math.floor(((b + 1) * len) / n));
    let p = 0;
    for (const ch of channels) for (let i = from; i < to && i < ch.length; i++) { const v = Math.abs(ch[i]); if (Number.isFinite(v) && v > p) p = Math.min(v, 1e6); }
    peaks[b] = p;
  }
  const max = Math.max(...peaks);
  return max > 0 ? peaks.map(v => v / max) : peaks;
}

export function formatClock(sec: number): string {
  const t = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

export function progressPercent(current: number, duration: number): number {
  if (!Number.isFinite(current) || !Number.isFinite(duration) || duration <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((current / duration) * 100)));
}

function zero(a: { fill(v: number): unknown } | null | undefined) { try { a?.fill(0); } catch { /* detached */ } }

/** Decodes a private copy of the bytes; always closes the context and zeroes input and PCM. Resolves null if unsupported. */
export async function decodePeaks(bytes: Uint8Array): Promise<number[] | null> {
  const w = globalThis as unknown as { AudioContext?: new () => AudioContext; webkitAudioContext?: new () => AudioContext };
  const Ctx = w.AudioContext ?? w.webkitAudioContext;
  if (!Ctx) { zero(bytes); return null; }
  const copy = bytes.slice();
  let ctx: AudioContext | null = null;
  const chans: Float32Array[] = [];
  try {
    ctx = new Ctx();
    const buf = await ctx.decodeAudioData(copy.buffer as ArrayBuffer);
    for (let i = 0; i < buf.numberOfChannels; i++) chans.push(buf.getChannelData(i));
    const peaks = peakBuckets(chans);
    return peaks.length ? peaks : null;
  } catch { return null; }
  finally {
    for (const ch of chans) zero(ch);
    zero(copy); zero(bytes);
    try { await ctx?.close(); } catch { /* ignore */ }
  }
}
