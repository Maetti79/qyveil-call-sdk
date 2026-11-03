let generation = 0;
const listeners = new Set<() => void>();
export function hideRead() {
  generation++;
  for (const listener of listeners) listener();
}
export function watchRead(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function beginRead() { hideRead(); const id = generation; return () => id === generation; }
export function currentRead() { const id = generation; return () => id === generation; }
export function validReadingSetting(value: unknown): value is number {
  return value === 0 || validReadSeconds(value);
}
export function validReadSeconds(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 300;
}
export function readDeadline(now: number, wall: number, seconds = 15) {
  // Browser enforcement / native countdown only. iPhone plaintext uses GuardClock
  // and a UIKit timer, so a suspended JS thread cannot extend its reading window.
  if (!validReadSeconds(seconds)) throw new Error('Bitte 1 bis 300 ganze Sekunden eingeben.');
  const duration = seconds * 1000;
  return { expired: (next: number, nextWall: number) => next - now >= duration || nextWall - wall >= duration || nextWall < wall,
    remaining: (next: number, nextWall: number) => Math.max(0, Math.ceil((duration - Math.max(next - now, nextWall - wall)) / 1000)) };
}