/** Session-only search data. Never write this data to storage or send it off-device. */
export type MessageKind = 'text' | 'voice' | 'image' | 'file' | 'location' | 'payment';
export type MessageSearchFilter = { query: string; kinds: MessageKind[] };
export const EMPTY_MESSAGE_SEARCH: MessageSearchFilter = { query: '', kinds: [] };
export const MESSAGE_KINDS: readonly MessageKind[] = ['text', 'voice', 'image', 'file', 'location', 'payment'];
export type SearchableMessage = { kind: MessageKind; value: string };

function normalize(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase().trim();
}
export function cleanMessageSearch(value: MessageSearchFilter): MessageSearchFilter {
  return {
    query: value.query.slice(0, 200).trim(),
    kinds: MESSAGE_KINDS.filter(kind => value.kinds.includes(kind)),
  };
}
export function messageSearchActive(value: MessageSearchFilter): boolean {
  return !!value.query.trim() || value.kinds.length > 0;
}

/** Called only after an authenticated, successful normal read and display.
 * An unknown policy, a password or one-time policy ALWAYS excludes the message.
 * Attachment names must come from the validated manifest, not ciphertext hints.
 */
export function searchableMessage(
  policy: { one_time: boolean; password_protected: boolean } | null | undefined,
  payload: { text?: unknown; one_time?: unknown; password_protected?: unknown; kind?: unknown },
  kind: MessageKind,
  filename?: string,
): SearchableMessage | null {
  if (policy?.one_time !== false || policy.password_protected !== false ||
      payload.one_time !== false || payload.password_protected === true ||
      payload.kind !== 'text') return null;
  if (!MESSAGE_KINDS.includes(kind)) return null;
  // Payment JSON, location/attachment manifests and media contents are NOT text.
  if (kind === 'text' || kind === 'location') {
    if (typeof payload.text !== 'string' || payload.text.length > 4096 ||
        payload.text.startsWith('QYVEIL_IMAGE_V1\n')) return null;
    return { kind, value: normalize(payload.text) };
  }
  return { kind, value: kind === 'payment' ? '' : normalize((filename ?? '').slice(0, 255)) };
}
export function matchesMessageSearch(entry: SearchableMessage | undefined, filter: MessageSearchFilter): boolean {
  if (!messageSearchActive(filter)) return true;
  if (!entry || (filter.kinds.length && !filter.kinds.includes(entry.kind))) return false;
  const query = normalize(filter.query);
  return !query || entry.value.includes(query);
}
