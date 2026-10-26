/** Local device time, not delivery confirmation or a trusted clock assertion. */
function validTime(time: unknown): time is number {
  return typeof time === 'number' && Number.isSafeInteger(time) && time > 0 && time <= 4_102_444_800_000;
}

/** Undated history stays first, in engine order; equal timestamps stay stable. */
export function chronologicalMessageIds(pending: readonly string[], archives: readonly string[],
  times?: Readonly<Record<string, number>>): string[] {
  const time = (id: string) => { const value = times?.[id]; return validTime(value) ? value : 0; };
  return [...pending, ...archives].sort((a, b) => time(a) - time(b));
}

export function messageDateTime(time: unknown, english: boolean): string {
  if (!validTime(time)) {
    return english ? 'Unknown time' : 'Unbekannte Zeit';
  }
  return new Intl.DateTimeFormat(english ? 'en-GB' : 'de-DE', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
  }).format(new Date(time));
}

export function shortMessageTime(time: unknown, english: boolean, now = Date.now()): string | null {
  if (!validTime(time)) return null;
  const date = new Date(time), today = new Date(now);
  const sameDay = date.getFullYear() === today.getFullYear()
    && date.getMonth() === today.getMonth() && date.getDate() === today.getDate();
  return new Intl.DateTimeFormat(english ? 'en-GB' : 'de-DE', {
    ...(sameDay ? {} : { day: '2-digit' as const, month: '2-digit' as const,
      ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' as const }) }),
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(date);
}
