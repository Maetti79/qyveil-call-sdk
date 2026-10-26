/** Expo Camera reports detection geometry in preview coordinates, not payload trust. */
export type QrMarkerRect = { x: number; y: number; width: number; height: number };
type Point = { x: number; y: number };
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const point = (v: unknown): v is Point => record(v) && finite(v.x) && finite(v.y);

export function qrDetectionRect(event: unknown, width: number, height: number): QrMarkerRect | null {
  if (!record(event) || !finite(width) || !finite(height) || width <= 0 || height <= 0) return null;
  let x: number, y: number, w: number, h: number;
  // Point order differs on iOS, Android and Web. Extents do not depend on order.
  if (Array.isArray(event.cornerPoints) && event.cornerPoints.length === 4 && event.cornerPoints.every(point)) {
    const xs = event.cornerPoints.map(p => p.x), ys = event.cornerPoints.map(p => p.y);
    x = Math.min(...xs); y = Math.min(...ys);
    w = Math.max(...xs) - x; h = Math.max(...ys) - y;
  } else {
    const bounds = event.bounds;
    if (!record(bounds) || !point(bounds.origin) || !record(bounds.size)
      || !finite(bounds.size.width) || !finite(bounds.size.height)) return null;
    x = bounds.origin.x; y = bounds.origin.y; w = bounds.size.width; h = bounds.size.height;
  }
  if (!finite(w) || !finite(h) || w <= 0 || h <= 0) return null;
  const left = Math.max(0, x), top = Math.max(0, y);
  const right = Math.min(width, x + w), bottom = Math.min(height, y + h);
  if (right - left < 4 || bottom - top < 4) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}
