import {
  assertRequestTarget, assertEncoded, parseIdentity, proofText, type DeviceIdentity, type TransportProof,
} from '@workspace/transport-protocol';
import type { TransportCredentials } from './credentials-types';

const DATABASE = 'qyveil-transport-credentials-v1';
export const transportAvailable = typeof indexedDB !== 'undefined' && !!globalThis.crypto?.subtle;
type Stored = DeviceIdentity & { privateKey: CryptoKey };
const utf8 = (value: string) => new TextEncoder().encode(value);
const base64url = (value: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(value)))
  .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
function cryptoAPI(): Crypto {
  if (!globalThis.crypto?.subtle || !globalThis.indexedDB) throw new Error('Secure transport credentials unavailable');
  return globalThis.crypto;
}
async function database(): Promise<IDBDatabase> {
  cryptoAPI();
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('identity');
    request.onerror = () => reject(new Error('Transport credential storage unavailable'));
    request.onblocked = () => reject(new Error('Transport credential storage blocked'));
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
  });
}
async function transact<T>(write: boolean, work: (store: IDBObjectStore, done: (value: T) => void) => void): Promise<T> {
  const db = await database();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('identity', write ? 'readwrite' : 'readonly', { durability: 'strict' });
      let value: T;
      tx.oncomplete = () => resolve(value);
      tx.onabort = tx.onerror = () => reject(new Error('Transport credential storage failed'));
      try { work(tx.objectStore('identity'), v => { value = v; }); }
      catch { tx.abort(); }
    });
  } finally { db.close(); }
}
async function stored(): Promise<Stored | null> {
  return transact(false, (store, done) => {
    const req = store.get('device');
    req.onsuccess = () => done(req.result ?? null);
  });
}
function valid(row: Stored): DeviceIdentity {
  const identity = parseIdentity(row);
  if (!row.privateKey || row.privateKey.type !== 'private' || row.privateKey.extractable
    || row.privateKey.algorithm.name !== 'Ed25519'
    || row.privateKey.usages.length !== 1 || row.privateKey.usages[0] !== 'sign')
    throw new Error('Invalid transport credential');
  return identity;
}

/**
 * Browser-development credential. Non-extractable WebCrypto keys are stored in
 * IndexedDB; this is NOT the iOS ThisDeviceOnly/hardware isolation guarantee.
 * Unsupported Ed25519 fails closed, without a JavaScript/raw-key fallback.
 */
export const transportCredentials: TransportCredentials = {
  async current() { const row = await stored(); return row ? valid(row) : null; },
  async create() {
    const snapshot = await transact<{ row: Stored | null; generation: number }>(false, (store, done) => {
      const req = store.get('device');
      req.onsuccess = () => {
        const generation = store.get('generation');
        generation.onsuccess = () => done({ row: req.result ?? null, generation: generation.result ?? 0 });
      };
    });
    if (snapshot.row) return valid(snapshot.row);
    const crypto = cryptoAPI();
    const keys = await crypto.subtle.generateKey({ name: 'Ed25519' }, false, ['sign', 'verify']) as CryptoKeyPair;
    const publicBytes = await crypto.subtle.exportKey('raw', keys.publicKey);
    const address = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', publicBytes)),
      x => x.toString(16).padStart(2, '0')).join('');
    const candidate: Stored = { address, publicKey: base64url(publicBytes), privateKey: keys.privateKey };
    // Concurrent tabs must use the first committed identity, not replace it.
    return transact(true, (store, done) => {
      const generation = store.get('generation');
      generation.onsuccess = () => {
        if ((generation.result ?? 0) !== snapshot.generation) { store.transaction.abort(); return; }
        const req = store.get('device');
        req.onsuccess = () => {
          try {
            if (req.result) { done(valid(req.result)); return; }
            store.add(candidate, 'device');
            done(valid(candidate));
          } catch { store.transaction.abort(); }
        };
      };
    });
  },
  async proof(identity, method, path, body): Promise<TransportProof> {
    assertRequestTarget(method, path);
    if (utf8(body).length > 8192) throw new Error('Transport body too large');
    if (method === 'WSS') assertEncoded(body, 32);
    const row = await stored();
    if (!row || valid(row).address !== identity.address || row.publicKey !== identity.publicKey)
      throw new Error('Transport identity changed');
    const crypto = cryptoAPI();
    const nonce = base64url(crypto.getRandomValues(new Uint8Array(24)));
    const timestamp = String(Date.now());
    const digest = base64url(await crypto.subtle.digest('SHA-256', utf8(body)));
    const signature = base64url(await crypto.subtle.sign('Ed25519', row.privateKey,
      utf8(proofText(method, path, timestamp, nonce, digest))));
    const stillCurrent = await stored();
    if (!stillCurrent || stillCurrent.publicKey !== row.publicKey) throw new Error('Transport identity changed');
    return { address: identity.address, timestamp, nonce, signature };
  },
  async erase() {
    await transact<void>(true, (store, done) => {
      const generation = store.get('generation');
      generation.onsuccess = () => {
        const next = (generation.result ?? 0) + 1;
        if (!Number.isSafeInteger(next)) { store.transaction.abort(); return; }
        store.put(next, 'generation');
        store.delete('device');
        store.delete('state');
        store.delete('state-key');
        done(undefined);
      };
    });
  },
};

/** Encrypted local routing/consent data. This key is unrelated to message/PIN keys. */
export async function loadTransportState(): Promise<string> {
  const value = await transact<{ key?: CryptoKey; data?: { nonce: Uint8Array; bytes: ArrayBuffer } }>(false, (store, done) => {
    const key = store.get('state-key'), data = store.get('state');
    data.onsuccess = () => done({ key: key.result, data: data.result });
  });
  if (!value.data) return '{"contacts":{}}';
  if (!value.key) throw new Error('Transport state key unavailable');
  const plain = await cryptoAPI().subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(value.data.nonce),
    additionalData: utf8('qyveil-transport-state-v1') }, value.key, value.data.bytes);
  return new TextDecoder('utf-8', { fatal: true }).decode(plain);
}
export async function saveTransportState(text: string): Promise<void> {
  if (utf8(text).length > 65536) throw new Error('Transport state too large');
  const candidate = await cryptoAPI().subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const key = await transact<CryptoKey>(true, (store, done) => {
    const req = store.get('state-key');
    req.onsuccess = () => { if (req.result) done(req.result); else { store.add(candidate, 'state-key'); done(candidate); } };
  });
  const nonce = cryptoAPI().getRandomValues(new Uint8Array(12));
  const bytes = await cryptoAPI().subtle.encrypt({ name: 'AES-GCM', iv: nonce,
    additionalData: utf8('qyveil-transport-state-v1') }, key, utf8(text));
  await transact<void>(true, (store, done) => { store.put({ nonce, bytes }, 'state'); done(undefined); });
}
