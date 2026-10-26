import { x25519 } from '@noble/curves/ed25519.js';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { gcm } from '@noble/ciphers/aes.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { base64urlnopad } from '@scure/base';

export const VERSION = 1;
export const MAX_TEXT_CHARS = 1000;
export const MAX_LINK_CHARS = 12000;
const MAX_CIPHER_BYTES = MAX_TEXT_CHARS * 6 + 512;
export type LinkMode = 'custom' | 'https';
export interface Connection {
  id: string;
  name: string;
  publicKey: string;
  peerPublicKey?: string;
  createdAt: number;
}
export interface Packet {
  v: 1;
  connection: string;
  sender: string;
  recipient: string;
  nonce: string;
  cipher: string;
}
export interface MessageBody {
  v: 1;
  id: string;
  connection: string;
  createdAt: number;
  text: string;
}
const utf8 = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(b);
export const encode = (b: Uint8Array) => base64urlnopad.encode(b);
export function decode(s: unknown, length?: number): Uint8Array {
  if (typeof s !== 'string' || !s.length || !/^[A-Za-z0-9_-]+$/.test(s)) {
    throw new Error('Ungültige Base64URL-Kodierung.');
  }
  let b: Uint8Array;
  try { b = base64urlnopad.decode(s); } catch { throw new Error('Ungültige Base64URL-Kodierung.'); }
  if (length !== undefined && b.length !== length) throw new Error('Ungültige Feldgröße.');
  if (encode(b) !== s) throw new Error('Nicht-kanonische Kodierung.');
  return b;
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Ungültiges Paketformat.');
  return value as Record<string, unknown>;
}
function fields(value: Record<string, unknown>, names: string[]) {
  if (Object.keys(value).sort().join(',') !== names.sort().join(',')) throw new Error('Unbekannte oder fehlende Paketfelder.');
}
function readJSON(encoded: string): Record<string, unknown> {
  try { return object(JSON.parse(text(decode(encoded)))); } catch (e) {
    if (e instanceof Error && e.message.startsWith('Ungültige')) throw e;
    throw new Error('Das Paket ist nicht lesbar.');
  }
}
export const byteLength = (value: string) => utf8(value).length;
// Count Unicode code points, not UTF-16 units or UTF-8 bytes.
export const characterLength = (value: string) => Array.from(value).length;
export function publicKeyFor(secret: Uint8Array) {
  if (secret.length !== 32) throw new Error('Ungültiger lokaler Schlüssel.');
  return encode(x25519.getPublicKey(secret));
}
export function fingerprint(publicKey: string) {
  return Array.from(sha256(decode(publicKey, 32)), b => b.toString(16).padStart(2, '0'))
    .join('').toUpperCase().match(/.{1,4}/g)!.join(' ');
}
export function qrFor(connection: Connection) {
  const data = encode(utf8(JSON.stringify({ v: VERSION, connection: connection.id, publicKey: connection.publicKey })));
  return `cryptlink://connect?data=${data}`;
}
export function parseQR(raw: string) {
  if (raw.length > 1000) throw new Error('Der QR-Code ist zu groß.');
  let url: URL;
  try { url = new URL(raw.trim()); } catch { throw new Error('Kein CryptLink-Verbindungscode.'); }
  if (url.protocol !== 'cryptlink:' || url.hostname !== 'connect' || !['', '/'].includes(url.pathname) || url.hash) {
    throw new Error('Kein CryptLink-Verbindungscode.');
  }
  if ([...url.searchParams.keys()].join(',') !== 'data') throw new Error('Ungültiger Verbindungscode.');
  const value = readJSON(url.searchParams.get('data') ?? '');
  fields(value, ['v', 'connection', 'publicKey']);
  if (value.v !== VERSION) throw new Error('Diese Protokollversion wird nicht unterstützt.');
  decode(value.connection, 16);
  try {
    const probe = x25519.getSharedSecret(new Uint8Array(32).fill(1), decode(value.publicKey, 32));
    probe.fill(0);
  } catch { throw new Error('Der QR-Code enthält einen ungültigen öffentlichen Schlüssel.'); }
  return { id: value.connection as string, publicKey: value.publicKey as string };
}
export function normalizeDomain(input: string) {
  const value = input.trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/.test(value) || !value.includes('.') || value.includes('..')) {
    throw new Error('Bitte nur einen gültigen Domainnamen ohne https:// oder Pfad eingeben.');
  }
  const url = new URL(`https://${value}`);
  if (url.hostname !== value || url.port || url.pathname !== '/') throw new Error('Ungültige HTTPS-Domain.');
  return value;
}
function header(packet: Omit<Packet, 'cipher'> | Packet) {
  return utf8(JSON.stringify({
    v: packet.v, connection: packet.connection, sender: packet.sender,
    recipient: packet.recipient, nonce: packet.nonce,
  }));
}
function derive(secret: Uint8Array, peer: string, packet: Omit<Packet, 'cipher'> | Packet) {
  const shared = x25519.getSharedSecret(secret, decode(peer, 32));
  try {
    return hkdf(sha256, shared, utf8('CryptLink/v1'),
      utf8(`message/${packet.connection}/${packet.sender}/${packet.recipient}`), 32);
  } finally { shared.fill(0); }
}
export function sealMessage(
  contact: Connection, secret: Uint8Array, content: string,
  nonce: Uint8Array, messageId: Uint8Array, createdAt: number,
) {
  if (!contact.peerPublicKey) throw new Error('Zuerst den öffentlichen Schlüssel des Kontakts scannen.');
  if (!content.trim()) throw new Error('Bitte eine Nachricht schreiben.');
  if (characterLength(content) > MAX_TEXT_CHARS) throw new Error(`Die Nachricht überschreitet ${MAX_TEXT_CHARS} Zeichen.`);
  if (nonce.length !== 24 || messageId.length !== 16) throw new Error('Ungültige Zufallswerte.');
  if (publicKeyFor(secret) !== contact.publicKey) throw new Error('Der lokale Schlüssel passt nicht zur Verbindung.');
  const base = { v: VERSION as 1, connection: contact.id, sender: contact.publicKey, recipient: contact.peerPublicKey, nonce: encode(nonce) };
  const body: MessageBody = { v: VERSION, id: encode(messageId), connection: contact.id, createdAt, text: content };
  const key = derive(secret, contact.peerPublicKey, base);
  try {
    const cipher = xchacha20poly1305(key, nonce, header(base)).encrypt(utf8(JSON.stringify(body)));
    return { packet: { ...base, cipher: encode(cipher) }, body };
  } finally { key.fill(0); }
}
export function messageLink(packet: Packet, mode: LinkMode, domain: string) {
  const data = encode(utf8(JSON.stringify(packet)));
  const link = mode === 'https' ? `https://${normalizeDomain(domain)}/m#${data}` : `cryptlink://message?data=${data}`;
  if (link.length > MAX_LINK_CHARS) throw new Error(`Der verschlüsselte Link überschreitet ${MAX_LINK_CHARS} Zeichen. Bitte den Text kürzen.`);
  return link;
}
export function parseMessageLink(raw: string, domain: string): Packet {
  const link = raw.trim();
  if (!link.length || link.length > MAX_LINK_CHARS) throw new Error('Der Link ist leer oder zu groß.');
  let url: URL;
  try { url = new URL(link); } catch { throw new Error('Kein gültiger CryptLink-Link.'); }
  let data: string;
  if (url.protocol === 'cryptlink:' && url.hostname === 'message' && ['', '/'].includes(url.pathname) && !url.hash) {
    if ([...url.searchParams.keys()].join(',') !== 'data') throw new Error('Ungültige Linkparameter.');
    data = url.searchParams.get('data') ?? '';
  } else if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    ['/m', '/m/'].includes(url.pathname) && !url.search && domain && url.hostname === normalizeDomain(domain)) {
    data = url.hash.slice(1);
  } else { throw new Error('Linkformat oder HTTPS-Domain wird nicht unterstützt.'); }
  const p = readJSON(data);
  fields(p, ['v', 'connection', 'sender', 'recipient', 'nonce', 'cipher']);
  if (p.v !== VERSION) throw new Error('Diese Nachricht verwendet eine nicht unterstützte Protokollversion.');
  decode(p.connection, 16); decode(p.sender, 32); decode(p.recipient, 32); decode(p.nonce, 24);
  const cipher = decode(p.cipher);
  if (cipher.length < 16 || cipher.length > MAX_CIPHER_BYTES) throw new Error('Ungültige Nachrichtengröße.');
  return p as unknown as Packet;
}
export function openMessage(packet: Packet, contact: Connection, secret: Uint8Array): MessageBody {
  if (packet.connection !== contact.id || packet.recipient !== contact.publicKey ||
    packet.sender !== contact.peerPublicKey || publicKeyFor(secret) !== contact.publicKey) {
    throw new Error('Die Nachricht passt nicht zu den bestätigten Schlüsseln dieser Verbindung.');
  }
  const key = derive(secret, packet.sender, packet);
  let plain: Uint8Array;
  try {
    plain = xchacha20poly1305(key, decode(packet.nonce, 24), header(packet)).decrypt(decode(packet.cipher));
  } catch { throw new Error('Authentifizierung fehlgeschlagen. Die Nachricht wurde nicht übernommen.'); }
  finally { key.fill(0); }
  try {
    const body = object(JSON.parse(text(plain)));
    fields(body, ['v', 'id', 'connection', 'createdAt', 'text']);
    decode(body.id, 16);
    if (body.v !== VERSION || body.connection !== contact.id || typeof body.text !== 'string' ||
      !body.text.trim() || characterLength(body.text) > MAX_TEXT_CHARS ||
      !Number.isSafeInteger(body.createdAt) || (body.createdAt as number) <= 0 ||
      (body.createdAt as number) > Date.now() + 86400000) {
      throw new Error('Ungültiger authentifizierter Nachrichteninhalt.');
    }
    return body as unknown as MessageBody;
  } catch (e) {
    if (e instanceof Error && e.message === 'Ungültiger authentifizierter Nachrichteninhalt.') throw e;
    throw new Error('Der authentifizierte Nachrichteninhalt ist ungültig.');
  } finally { plain.fill(0); }
}
export function sealVault(value: unknown, key: Uint8Array, nonce: Uint8Array) {
  if (key.length !== 32 || nonce.length !== 12) throw new Error('Invalid AES-256-GCM storage parameters.');
  const plain = utf8(JSON.stringify(value));
  try {
    const ciphertext = gcm(key, nonce, utf8('CryptLink/local-vault/aes256gcm/v2')).encrypt(plain);
    return JSON.stringify({ v: 2, nonce: encode(nonce), cipher: encode(ciphertext) });
  } finally { plain.fill(0); }
}
export function openVault(raw: string, key: Uint8Array): unknown {
  try {
    const envelope = object(JSON.parse(raw));
    fields(envelope, ['v', 'nonce', 'cipher']);
    if (envelope.v !== 2 || key.length !== 32) throw new Error();
    const plain = gcm(key, decode(envelope.nonce, 12), utf8('CryptLink/local-vault/aes256gcm/v2')).decrypt(decode(envelope.cipher));
    try { return JSON.parse(text(plain)); } finally { plain.fill(0); }
  } catch { throw new Error('Der lokale Datenspeicher kann nicht authentifiziert werden. Es wurden keine Daten überschrieben.'); }
}