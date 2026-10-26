/** Development-browser equivalent of the native playback coverage meter. */
export class PlaybackCoverage {
  private ranges: [number, number][] = [];
  private previous?: [number, number, boolean];
  constructor(readonly duration: number) {}
  discontinuity(position: number, clock: number, playing: boolean) {
    this.previous = [position, clock, playing];
  }
  sample(position: number, clock: number, playing: boolean, ended = false): boolean {
    if (!Number.isFinite(this.duration) || this.duration <= 0 || !Number.isFinite(position) || !Number.isFinite(clock)) return false;
    const at = Math.min(this.duration, Math.max(0, position)), prev = this.previous;
    this.previous = [at, clock, playing];
    if (prev) {
      const [last, time, active] = prev, delta = at - last, elapsed = clock - time;
      if (active && elapsed >= 0 && delta > 0 && delta <= elapsed + 0.1) {
        let start = last, end = at;
        const merged: [number, number][] = [];
        for (const [a, b] of this.ranges) {
          if (b < start) merged.push([a, b]);
          else if (end < a) { merged.push([start, end]); start = a; end = b; }
          else { start = Math.min(start, a); end = Math.max(end, b); }
        }
        merged.push([start, end]);
        if (merged.length <= 128) this.ranges = merged;
      }
    }
    const played = this.ranges.reduce((sum, [a, b]) => sum + b - a, 0);
    return this.duration < 5 ? ended && played >= this.duration - 0.000001 : played >= this.duration * 0.95;
  }
}

export function imageFullyVisible(element: HTMLElement | null): boolean {
  if (!element || document.hidden || !document.hasFocus()) return false;
  const rect = element.getBoundingClientRect();
  // Geometry alone also counts an image hidden behind a modal. Require the
  // displayed image area to be the actual hit target at its centre.
  const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
  if (!hit || !element.contains(hit)) return false;
  let left = Math.max(0, rect.left), top = Math.max(0, rect.top);
  let right = Math.min(window.innerWidth, rect.right), bottom = Math.min(window.innerHeight, rect.bottom);
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.visibility !== 'visible' || Number(style.opacity) < 0.99 || style.display === 'none') return false;
    if (/(hidden|clip|scroll|auto)/.test(`${style.overflow} ${style.overflowX} ${style.overflowY}`)) {
      const r = node.getBoundingClientRect();
      left = Math.max(left, r.left); right = Math.min(right, r.right);
      top = Math.max(top, r.top); bottom = Math.min(bottom, r.bottom);
    }
  }
  return rect.width > 0 && rect.height > 0 &&
    Math.max(0, right - left) * Math.max(0, bottom - top) >= rect.width * rect.height * 0.95;
}
