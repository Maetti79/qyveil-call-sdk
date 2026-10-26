import type { InboxEntry } from './packet';

export interface InboxStore {
  enqueue(packet: string): Promise<InboxEntry>;
  remove(id: string): Promise<void>;
}
// Serialise imports only, not Read/Send or the cryptographic engine.
export function inboxImporter(store: InboxStore) {
  let tail: Promise<unknown> = Promise.resolve();
  return function importPacket<T>(
    request: Record<string, unknown>,
    commit: (request: Record<string, unknown>) => Promise<T>,
  ): Promise<T> {
    const operation = async () => {
      if (typeof request.packet !== 'string') throw new Error('Invalid inbox packet');
      const entry = await store.enqueue(request.packet);
      // A durable queue receipt time precedes the later PIN-unlocked import.
      const result = await commit({
        ...request, packet: entry.packet,
        ...(request.received_at !== undefined ? { received_at: entry.receivedAt } : {}),
      });
      // A failed commit MUST retain ciphertext. A crash before remove is safe:
      // the existing engine detects the repeated Import.
      await store.remove(entry.id);
      return result;
    };
    const result = tail.then(operation, operation);
    tail = result.catch(() => undefined);
    return result;
  };
}

export async function drainInbox({
  list, contacts, live, commit,
}: {
  list(): Promise<InboxEntry[]>;
  contacts: ReadonlyArray<{ id: string; confirmed: boolean; message_time_support?: number }>;
  live(): boolean;
  commit(request: Record<string, unknown>): Promise<unknown>;
}): Promise<{ imported: number; deferred: number }> {
  let imported = 0, deferred = 0;
  const rows = await list();
  for (const entry of rows) {
    if (!live()) { deferred += rows.length - imported - deferred; break; }
    const contact = contacts.find(p => p.id === entry.connection && p.confirmed);
    if (!contact) { deferred++; continue; }
    try {
      await commit({
        operation: 'Import', packet: entry.packet,
        ...(contact.message_time_support === 1 ? { received_at: entry.receivedAt } : {}),
      });
      imported++;
    } catch { deferred++; }
  }
  return { imported, deferred };
}
