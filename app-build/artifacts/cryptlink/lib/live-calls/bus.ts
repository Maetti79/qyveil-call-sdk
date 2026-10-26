// Foreground-only, in-memory connection bus. No call keys or control messages
// are persisted; disconnect invalidates the active call.
export type CallLink = {
  connection: string; session: string; own: string; peer: string;
  iceServers: RTCIceServer[]; send(value: unknown): void;
};
type Event = { type: 'open'; link: CallLink } |
  { type: 'control'; link: CallLink; value: unknown } |
  { type: 'close'; link: CallLink };
const links = new Map<string, CallLink>();
const observers = new Set<(event: Event) => void>();
const wanted = new Set<string>();
export const callBus = {
  wanted: (id: string) => wanted.has(id),
  request(id: string) { wanted.add(id); },
  release(id: string) { wanted.delete(id); },
  get: (id: string) => links.get(id),
  subscribe(fn: (event: Event) => void) { observers.add(fn); return () => { observers.delete(fn); }; },
  open(link: CallLink) { links.set(link.connection, link); for (const fn of observers) fn({ type: 'open', link }); },
  receive(link: CallLink, value: unknown) {
    if (links.get(link.connection) === link) for (const fn of observers) fn({ type: 'control', link, value });
  },
  close(link: CallLink) {
    if (links.get(link.connection) !== link) return;
    links.delete(link.connection);
    for (const fn of observers) fn({ type: 'close', link });
  },
};
