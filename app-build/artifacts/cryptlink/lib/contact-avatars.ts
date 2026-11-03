import AsyncStorage from '@react-native-async-storage/async-storage';
import { gcm } from '@noble/ciphers/aes.js';
import { base64urlnopad } from '@scure/base';
import { getRandomBytes } from 'expo-crypto';
import { WHEN_UNLOCKED_THIS_DEVICE_ONLY } from 'expo-secure-store';
import * as keyStorage from './key-storage';

const PREFIX = 'qyveil.contact-avatar.v1:';
const INDEX = PREFIX + 'index';
const KEY = 'qyveil.contact-avatar-key.v1';
const MAX_BYTES = 1024 * 1024;
const idOk = (id: string) => /^[a-f0-9]{32}$/.test(id) && id !== '00000000000000000000000000000000';
let tail: Promise<unknown> = Promise.resolve();
function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = tail.then(work, work);
  tail = next.catch(() => {});
  return next;
}
async function key(create: boolean): Promise<Uint8Array | null> {
  let raw = await keyStorage.getItemAsync(KEY);
  if (!raw && create) {
    const fresh = getRandomBytes(32);
    try {
      raw = base64urlnopad.encode(fresh);
      await keyStorage.setItemAsync(KEY, raw, { keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY });
    } finally { fresh.fill(0); }
  }
  if (!raw) return null;
  const bytes = base64urlnopad.decode(raw);
  if (bytes.length !== 32) { bytes.fill(0); throw new Error('Avatar key damaged'); }
  return bytes;
}
async function index() {
  const ids: unknown = JSON.parse(await AsyncStorage.getItem(INDEX) ?? '[]');
  if (!Array.isArray(ids) || ids.length > 8 || ids.some(id => typeof id !== 'string' || !idOk(id))) {
    throw new Error('Avatar index damaged');
  }
  return ids as string[];
}
function aad(id: string) { return new TextEncoder().encode(`qyveil/contact-avatar/v1/${id}`); }

/** Local JPEG bytes are encrypted before AsyncStorage; the random key is device-bound on iPhone. */
export function saveContactAvatar(id: string, base64: string) {
  return serial(async () => {
    if (!idOk(id)) throw new Error('Invalid contact avatar');
    const plain = base64urlnopad.decode(base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
    if (plain.length < 4 || plain.length > MAX_BYTES || plain[0] !== 0xff || plain[1] !== 0xd8) {
      plain.fill(0); throw new Error('Only JPEG avatars up to 1 MB are supported');
    }
    const secret = await key(true);
    if (!secret) { plain.fill(0); throw new Error('Avatar key unavailable'); }
    const nonce = getRandomBytes(12);
    try {
      const ciphertext = gcm(secret, nonce, aad(id)).encrypt(plain);
      const record = JSON.stringify({ v: 1, n: base64urlnopad.encode(nonce), c: base64urlnopad.encode(ciphertext) });
      const ids = await index();
      if (!ids.includes(id) && ids.length >= 8) throw new Error('Avatar storage full');
      if (!ids.includes(id)) await AsyncStorage.setItem(INDEX, JSON.stringify([...ids, id]));
      await AsyncStorage.setItem(PREFIX + id, record);
    } finally { plain.fill(0); secret.fill(0); nonce.fill(0); }
  });
}
export function loadContactAvatar(id: string): Promise<string | null> {
  return serial(async () => {
    if (!idOk(id)) return null;
    const raw = await AsyncStorage.getItem(PREFIX + id);
    if (!raw) return null;
    const secret = await key(false);
    if (!secret) throw new Error('Avatar key unavailable');
    try {
      const record = JSON.parse(raw);
      if (record.v !== 1 || typeof record.n !== 'string' || typeof record.c !== 'string') throw new Error('Avatar damaged');
      const nonce = base64urlnopad.decode(record.n);
      const ciphertext = base64urlnopad.decode(record.c);
      if (nonce.length !== 12 || ciphertext.length > MAX_BYTES + 16) throw new Error('Avatar damaged');
      const plain = gcm(secret, nonce, aad(id)).decrypt(ciphertext);
      try {
        const encoded = base64urlnopad.encode(plain).replace(/-/g, '+').replace(/_/g, '/');
        return `data:image/jpeg;base64,${encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '=')}`;
      }
      finally { plain.fill(0); }
    } finally { secret.fill(0); }
  });
}
export function removeContactAvatar(id: string): Promise<void> {
  return serial(async () => {
    if (!idOk(id)) return;
    const ids = await index();
    await AsyncStorage.removeItem(PREFIX + id);
    if (ids.includes(id)) await AsyncStorage.setItem(INDEX, JSON.stringify(ids.filter(value => value !== id)));
  });
}
/** First remove all data, then the device-only key; interruption remains retryable. */
export function clearContactAvatars(): Promise<void> {
  return serial(async () => {
    const ids = await index();
    await AsyncStorage.multiRemove([...ids.map(id => PREFIX + id), INDEX]);
    await keyStorage.deleteItemAsync(KEY);
  });
}
