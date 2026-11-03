/** Synchronous admission before the first await. Native reservations remain the
 * durable send/export boundary; these leases cover already-running calls. */
const reservations = new Map<string, string>();
let unlocked = false, foreground = false, calls = 0, systemPending = false;
export const renewalActivity = {
  unlocked: () => unlocked,
  setUnlocked(value: boolean) { unlocked = value; },
  setForeground(value: boolean) { foreground = value; },
  ready: () => unlocked && foreground,
  setSystemPending(value: boolean) { systemPending = value; },
  forgetAfterErase(id?: string) {
    if (id === undefined) reservations.clear(); else reservations.delete(id);
  },
  busy: () => calls > 0 || systemPending,
  holdCall(): () => void {
    if (reservations.size) throw Error('Key renewal in progress. Try again shortly.');
    calls++;
    let done = false;
    return () => { if (!done) { done = true; calls--; } };
  },
  holdRenewal(id: string, op: string): () => void {
    if (!unlocked || calls || systemPending || (reservations.has(id) && reservations.get(id) !== op)) {
      throw Error('Contact is busy or locked');
    }
    reservations.set(id, op);
    return () => { if (reservations.get(id) === op) reservations.delete(id); };
  },
};
