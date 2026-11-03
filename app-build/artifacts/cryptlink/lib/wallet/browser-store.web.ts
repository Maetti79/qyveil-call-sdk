import { Keypair, StrKey } from '@stellar/stellar-sdk/base';
import { entropyToMnemonic, mnemonicToSeed, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha512 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { publicAccount, walletNetwork, type WalletNetwork } from './stellar';
import type { BrowserBackup } from './browser-wallet-types';

type Box = { iv: string; cipher: string };
type Wrap = Box & { salt: string };
export type BrowserRecord = {
  v: 1; network: WalletNetwork; owner: string; address: string; backedUp: boolean;
  wraps: Wrap[]; payload: Box;
};
const prefix = 'qyveil.browser-wallet.encrypted.v1.';
const utf8 = new TextEncoder();
const bytes = (data: Uint8Array) => data as unknown as BufferSource;
export const walletStorageKey = (network: WalletNetwork) => prefix + walletNetwork(network);
export const randomHex = (size: number) => bytesToHex(crypto.getRandomValues(new Uint8Array(size)));
const hex = (v: unknown, size?: number): v is string => typeof v === 'string' && /^[a-f0-9]+$/.test(v) &&
  v.length % 2 === 0 && (size === undefined || v.length === size * 2);
export function browserStorageReady() {
  return typeof window !== 'undefined' && !!globalThis.crypto?.subtle && typeof navigator !== 'undefined' &&
    !!navigator.locks?.request && typeof localStorage !== 'undefined';
}
export async function walletExclusive<T>(work: () => Promise<T>): Promise<T> {
  if (!browserStorageReady()) throw Error('BROWSER_STORAGE_UNAVAILABLE');
  return navigator.locks.request('qyveil.browser-wallet.mutation.v1', work);
}
export function loadBrowserRecord(network: WalletNetwork): { raw: string; record: BrowserRecord } | null {
  const raw = localStorage.getItem(walletStorageKey(network));
  if (raw === null) return null;
  try {
    if (raw.length > 24576) throw Error();
    const r = JSON.parse(raw) as BrowserRecord;
    if (r.v !== 1 || r.network !== network || !hex(r.owner, 32) || typeof r.backedUp !== 'boolean' ||
        !Array.isArray(r.wraps) || r.wraps.length < 1 || r.wraps.length > 2) throw Error();
    publicAccount(r.address);
    for (const w of r.wraps) if (!hex(w.salt, 16) || !hex(w.iv, 12) || !hex(w.cipher, 48)) throw Error();
    if (!hex(r.payload.iv, 12) || !hex(r.payload.cipher) || r.payload.cipher.length > 8192 ||
        r.payload.cipher.length < 32) throw Error();
    return { raw, record: r };
  } catch { throw Error('INVALID_WALLET_STORAGE'); }
}
export function saveBrowserRecord(record: BrowserRecord, expected: string | null) {
  const key = walletStorageKey(record.network);
  if (localStorage.getItem(key) !== expected) throw Error('WALLET_CHANGED');
  localStorage.setItem(key, JSON.stringify(record));
}
const aad = (r: Pick<BrowserRecord, 'network' | 'owner' | 'address'>, purpose: string) =>
  utf8.encode(JSON.stringify(['qyveil-browser-wallet-v1', r.network, r.owner, r.address, purpose]));
async function pinKey(pin: string, salt: string) {
  if (!/^\d{8}$/.test(pin)) throw Error('INVALID_PIN');
  const input = utf8.encode(pin);
  try {
    const material = await crypto.subtle.importKey('raw', bytes(input), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: bytes(hexToBytes(salt)), iterations: 600000, hash: 'SHA-256' },
      material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  } finally { input.fill(0); }
}
async function keyForWrap(material: string | CryptoKey, salt: string) {
  if (typeof material === 'string') return pinKey(material, salt);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: bytes(hexToBytes(salt)), iterations: 600000, hash: 'SHA-256' },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function seal(key: CryptoKey, input: Uint8Array, context: Uint8Array): Promise<Box> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: bytes(iv), additionalData: bytes(context), tagLength: 128 }, key, bytes(input));
  return { iv: bytesToHex(iv), cipher: bytesToHex(new Uint8Array(cipher)) };
}
async function open(key: CryptoKey, box: Box, context: Uint8Array) {
  return new Uint8Array(await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: bytes(hexToBytes(box.iv)), additionalData: bytes(context), tagLength: 128,
  }, key, bytes(hexToBytes(box.cipher))));
}
async function rootKey(root: Uint8Array) {
  return crypto.subtle.importKey('raw', bytes(root), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function wrapRoot(r: BrowserRecord, root: Uint8Array, material: string | CryptoKey): Promise<Wrap> {
  const salt = randomHex(16);
  return { salt, ...await seal(await keyForWrap(material, salt), root, aad(r, 'root')) };
}
export async function unwrapRoot(r: BrowserRecord, pin: string | CryptoKey) {
  for (const wrap of r.wraps) {
    try { return await open(await keyForWrap(pin, wrap.salt), wrap, aad(r, 'root')); } catch { /* try staged PIN-change wrap */ }
  }
  throw Error('WALLET_PIN_MISMATCH');
}
export async function openBrowserRecord(r: BrowserRecord, pin: string | CryptoKey) {
  const root = await unwrapRoot(r, pin);
  let decoded: Uint8Array | undefined;
  try {
    decoded = await open(await rootKey(root), r.payload, aad(r, 'payload'));
    const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(decoded)) as { seed: string; mnemonic?: string };
    if (!hex(payload.seed, 32)) throw Error('INVALID_WALLET_STORAGE');
    const seed = hexToBytes(payload.seed);
    if (Keypair.fromRawEd25519Seed(seed).publicKey() !== r.address) { seed.fill(0); throw Error('INVALID_WALLET_STORAGE'); }
    if (payload.mnemonic !== undefined && (typeof payload.mnemonic !== 'string' || !validateMnemonic(payload.mnemonic, wordlist))) {
      seed.fill(0); throw Error('INVALID_WALLET_STORAGE');
    }
    return { seed, mnemonic: payload.mnemonic };
  } finally { root.fill(0); decoded?.fill(0); }
}
/** Standard SEP-0005 / SLIP-0010 m/44'/148'/0', identical to native recovery. */
export async function recoverBrowserMaterial(recovery: string) {
  if (typeof recovery !== 'string' || recovery.length > 1024) throw Error('INVALID_RECOVERY');
  const input = recovery.trim();
  if (StrKey.isValidEd25519SecretSeed(input)) return { seed: new Uint8Array(StrKey.decodeEd25519SecretSeed(input)) };
  const mnemonic = input.normalize('NFKD').toLowerCase().replace(/\s+/g, ' ');
  if (!validateMnemonic(mnemonic, wordlist)) throw Error('INVALID_RECOVERY');
  const bip = await mnemonicToSeed(mnemonic);
  let derived = hmac(sha512, utf8.encode('ed25519 seed'), bip);
  bip.fill(0);
  try {
    for (const index of [44, 148, 0]) {
      const data = new Uint8Array(37); data.set(derived.subarray(0, 32), 1);
      new DataView(data.buffer).setUint32(33, (index + 0x80000000) >>> 0, false);
      const next = hmac(sha512, derived.subarray(32), data);
      data.fill(0); derived.fill(0); derived = next;
    }
    return { seed: derived.slice(0, 32), mnemonic };
  } finally { derived.fill(0); }
}
export async function newBrowserRecord(network: WalletNetwork, owner: string, wrapMaterial: string | CryptoKey, recovery?: string) {
  const entropy = crypto.getRandomValues(new Uint8Array(32));
  let material: Awaited<ReturnType<typeof recoverBrowserMaterial>> | undefined;
  const root = crypto.getRandomValues(new Uint8Array(32));
  try {
    material = await recoverBrowserMaterial(recovery ?? entropyToMnemonic(entropy, wordlist));
    const r: BrowserRecord = { v: 1, network: walletNetwork(network), owner, address: Keypair.fromRawEd25519Seed(material.seed).publicKey(),
      backedUp: recovery !== undefined, wraps: [], payload: { iv: '', cipher: '' } };
    const data = utf8.encode(JSON.stringify({ seed: bytesToHex(material.seed), ...(material.mnemonic ? { mnemonic: material.mnemonic } : {}) }));
    try { r.payload = await seal(await rootKey(root), data, aad(r, 'payload')); } finally { data.fill(0); }
    r.wraps = [await wrapRoot(r, root, wrapMaterial)];
    const backup: BrowserBackup = material.mnemonic ? { kind: 'mnemonic', value: material.mnemonic } :
      { kind: 'secret', value: StrKey.encodeEd25519SecretSeed(material.seed) };
    return { record: r, backup };
  } finally { entropy.fill(0); root.fill(0); material?.seed.fill(0); }
}
