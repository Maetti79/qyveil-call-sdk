import { INBOX_PER_CONTACT, INBOX_TOTAL, inboxPacket, type InboxEntry } from './packet';

// Developer browser peer only. No push permission, service worker or telemetry.
const DATABASE = 'qyveil.ciphertext-inbox.v1';
function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 2);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('packets')) {
        const store = request.result.createObjectStore('packets', { keyPath: 'id' });
        store.createIndex('connection', 'connection');
      }
      if (!request.result.objectStoreNames.contains('guards')) request.result.createObjectStore('guards');
    };
    request.onerror = () => reject(new Error('Inbox storage unavailable'));
    request.onblocked = () => reject(new Error('Inbox storage blocked'));
    request.onsuccess = () => { request.result.onversionchange = () => request.result.close(); resolve(request.result); };
  });
}
async function transaction<T>(write: boolean, work: (store: IDBObjectStore, done: (value: T) => void, guards: IDBObjectStore) => void): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(['packets', 'guards'], write ? 'readwrite' : 'readonly', { durability: 'strict' });
      let value: T;
      tx.oncomplete = () => resolve(value);
      tx.onabort = tx.onerror = () => reject(new Error('Inbox operation failed'));
      try { work(tx.objectStore('packets'), next => { value = next; }, tx.objectStore('guards')); }
      catch { tx.abort(); }
    });
  } finally { db.close(); }
}
export async function enqueueWeb(raw: string, token?: string): Promise<InboxEntry> {
  const { packet, connection } = inboxPacket(raw);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(packet));
  const id = Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('');
  return transaction(true, (store, done, guards) => {
    const guard = guards.get(connection);
    guard.onsuccess = () => {
    if (token !== undefined && guard.result !== token) { store.transaction.abort(); return; }
    const lookup = store.get(id);
    lookup.onsuccess = () => {
      if (lookup.result) { done(lookup.result as InboxEntry); return; }
      const count = store.count();
      count.onsuccess = () => {
        if (count.result >= INBOX_TOTAL) { store.transaction.abort(); return; }
        const perContact = store.index('connection').count(connection);
        perContact.onsuccess = () => {
          if (perContact.result >= INBOX_PER_CONTACT) { store.transaction.abort(); return; }
          const all = store.getAll();
          all.onsuccess = () => {
            if ((all.result as InboxEntry[]).reduce((n, x) => n + x.packet.length, 0) + packet.length > 32 * 1024 * 1024) {
              store.transaction.abort(); return;
            }
            const row: InboxEntry = { id, connection, packet, receivedAt: Date.now() };
            const insert = store.add(row);
            insert.onsuccess = () => done(row);
          };
        };
      };
    };
    };
  });
}
export async function grantWeb(connection: string, token: string): Promise<void> {
  if (!/^[a-f0-9]{32}$/.test(connection) || !/^[a-f0-9]{64}$/.test(token)) throw new Error('Invalid inbox authorisation');
  await transaction<void>(true, (_store, done, guards) => { guards.put(token, connection); done(undefined); });
}
export async function revokeWeb(connection: string): Promise<void> {
  await transaction<void>(true, (_store, done, guards) => { guards.delete(connection); done(undefined); });
}
export async function listWeb(): Promise<InboxEntry[]> {
  const rows = await transaction<InboxEntry[]>(false, (store, done) => {
    const request = store.getAll();
    request.onsuccess = () => done(request.result as InboxEntry[]);
  });
  return rows.sort((a, b) => a.receivedAt - b.receivedAt || a.id.localeCompare(b.id));
}
export async function removeWeb(id: string): Promise<void> {
  await transaction<void>(true, (store, done) => { store.delete(id); done(undefined); });
}
export async function clearWeb(connection?: string): Promise<void> {
  await transaction<void>(true, (store, done, guards) => {
    if (!connection) { guards.clear(); store.clear(); done(undefined); return; }
    guards.delete(connection);
    const cursor = store.index('connection').openCursor(connection);
    cursor.onsuccess = () => {
      if (!cursor.result) { done(undefined); return; }
      cursor.result.delete(); cursor.result.continue();
    };
  });
}
