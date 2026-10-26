const listeners = new Set<() => void>();
const queued = new Set<() => void>();
export function notifyCiphertextQueued() { for (const listener of queued) listener(); }
export function watchCiphertextQueued(listener: () => void) {
  queued.add(listener); return () => { queued.delete(listener); };
}
/** No content, contact names or plaintext crosses this notification boundary. */
export function notifyInboxImported() {
  for (const listener of listeners) listener();
}
export function watchInboxImported(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
