import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

// Transport framing only, NOT authentication. MLS validates the assembled
// KeyPackage/Welcome. Frames enter pairing solely through the live camera.
const PREFIX = 'QVPAIR3|';
const CHUNK = 480;
const MAX = CHUNK * 64;
const MESSAGE_MAX = 32768;
const digest = (value: string) => bytesToHex(sha256(utf8ToBytes(value)));
export function pairingFrames(value: string): string[] {
  return transportFrames(value, false);
}
export function messageFrames(value: string): string[] {
  return transportFrames(value, true);
}
function transportFrames(value: string, message: boolean): string[] {
  if (!value || value.length > (message ? MESSAGE_MAX : MAX) || !/^[\x20-\x7e]+$/.test(value)) throw new Error('QR code exceeds bounds');
  if (value.length <= 900) return [value];
  const count = Math.ceil(value.length / CHUNK);
  const hash = digest(value);
  return Array.from({ length: count }, (_, i) => `${message ? 'QVMSG3|' : PREFIX}${hash}|${count}|${i}|${value.slice(i * CHUNK, (i + 1) * CHUNK)}`);
}
export class PairingCollector {
  private readonly message: boolean;
  constructor(message = false) { this.message = message; }
  private hash = '';
  private parts = new Map<number, string>();
  private deadline = 0;
  total = 0;
  get received() { return this.parts.size; }
  reset() { this.hash = ''; this.parts.clear(); this.deadline = 0; this.total = 0; }
  accept(value: string, now = Date.now()): string | null {
    const prefix = this.message ? 'QVMSG3|' : PREFIX;
    const max = this.message ? MESSAGE_MAX : MAX;
    if (!value.startsWith(prefix)) {
      this.reset();
      if (!value || value.length > max || /^QV(?:PAIR|MSG)3\|/.test(value)) throw new Error('Invalid QR code');
      return value;
    }
    try {
      const m = /^QV(?:PAIR|MSG)3\|([a-f0-9]{64})\|([1-9][0-9]?)\|(0|[1-9][0-9]?)\|([\s\S]{1,480})$/.exec(value);
      if (!m) throw new Error();
      const [, hash, totalRaw, indexRaw, part] = m;
      const total = Number(totalRaw), index = Number(indexRaw);
      if (total > Math.ceil(max / CHUNK) || index >= total || (index < total - 1 && part.length !== CHUNK)) throw new Error();
      if (this.hash && (this.hash !== hash || this.total !== total || now > this.deadline)) throw new Error();
      if (!this.hash) { this.hash = hash; this.total = total; this.deadline = now + 120000; }
      const old = this.parts.get(index);
      if (old !== undefined && old !== part) throw new Error();
      this.parts.set(index, part);
      if (this.parts.size !== total) return null;
      const joined = Array.from({ length: total }, (_, i) => this.parts.get(i)!).join('');
      if (joined.length > max || digest(joined) !== hash) throw new Error();
      this.reset(); return joined;
    } catch { this.reset(); throw new Error('Pairing frames are damaged, mixed or expired; scan again'); }
  }
}
