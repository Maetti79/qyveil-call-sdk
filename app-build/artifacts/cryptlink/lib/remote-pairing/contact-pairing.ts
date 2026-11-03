import { sha384 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import type { LabPeer } from '../ratchet-lab';

type Request = <T>(input: Record<string, unknown>) => Promise<T>;
export interface ContactPairing {
  offer(): Promise<string>;
  join(raw: string): Promise<string>;
  accept(raw: string): Promise<void>;
  context(): { offer: string; answer: string; code: string };
  confirm(active: () => boolean): Promise<void>;
  cancel(): Promise<void>;
}
function bundle(raw: string, role: 'offer' | 'answer') {
  if (typeof raw !== 'string' || utf8ToBytes(raw).length > 24576) throw new Error('Invalid MLS bundle');
  const value = JSON.parse(raw);
  if (!value || value.domain !== 'qyveil-messages-mls3' || value.version !== 3 || value.suite !== 82
    || value.role !== role || typeof value.connection !== 'string' || !/^[a-f0-9]{32}$/.test(value.connection)) throw new Error('Wrong MLS bundle');
  return value as { connection: string };
}
const code = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:[a-f0-9]{4}-){23}[a-f0-9]{4}$/.test(value);

/** Stages real, unconfirmed MLS state. Never bypasses engine signature/Welcome
 * checks, never confirms from an invitation code, and only retires its own new
 * connection on cancellation. Existing contacts are not imported or replaced.
 */
export class ExperimentalContactPairing implements ContactPairing {
  private peer?: LabPeer;
  private offerRaw = '';
  private answerRaw = '';
  private cancelled = false;
  private completed = false;
  constructor(private request: Request) {}
  private live() { if (this.cancelled || this.completed) throw new Error('MLS pairing closed'); }
  private async capture(peer: LabPeer, role: 'offer' | 'answer') {
    if (peer.confirmed || peer.can_send || peer.role !== role || bundle(peer.bundle, role).connection !== peer.id) throw new Error('Unexpected MLS state');
    this.peer = peer;
    if (this.cancelled) { await this.request({ operation: 'Retire', id: peer.id }); throw new Error('MLS pairing cancelled'); }
  }
  async offer() {
    this.live(); if (this.peer) throw new Error('MLS offer already staged');
    const peer = await this.request<LabPeer>({ operation: 'Offer' });
    await this.capture(peer, 'offer');
    this.offerRaw = peer.bundle;
    return this.offerRaw;
  }
  async join(raw: string) {
    this.live(); if (this.peer) throw new Error('MLS answer already staged');
    const info = bundle(raw, 'offer');
    // The engine rejects duplicate/existing IDs and validates the signed
    // KeyPackage itself. Never use the scanner's auto-confirm shortcut.
    const peer = await this.request<LabPeer>({ operation: 'Join', bundle: raw });
    await this.capture(peer, 'answer');
    if (peer.id !== info.connection || !code(peer.code)) throw new Error('Invalid MLS answer');
    this.offerRaw = raw; this.answerRaw = peer.bundle;
    return this.answerRaw;
  }
  async accept(raw: string) {
    this.live();
    if (!this.peer || !this.offerRaw || this.answerRaw || bundle(raw, 'answer').connection !== this.peer.id) throw new Error('Wrong MLS answer');
    const peer = await this.request<LabPeer>({ operation: 'Answer', id: this.peer.id, bundle: raw });
    await this.capture(peer, 'offer');
    if (!code(peer.code) || peer.bundle !== this.offerRaw) throw new Error('Invalid MLS transcript');
    this.answerRaw = raw;
  }
  context() {
    this.live();
    if (!this.peer || !this.offerRaw || !this.answerRaw || !code(this.peer.code)) throw new Error('Incomplete MLS exchange');
    // Independent full canonical engine fingerprint check, not a short hash.
    const expected = bytesToHex(sha384(utf8ToBytes(`qyveil-messages-mls3/verification\0${JSON.stringify(JSON.parse(this.offerRaw))}\0${JSON.stringify(JSON.parse(this.answerRaw))}`)));
    if (this.peer.code.replaceAll('-', '') !== expected) throw new Error('Engine MLS fingerprint mismatch');
    return { offer: this.offerRaw, answer: this.answerRaw, code: this.peer.code };
  }
  async confirm(active: () => boolean) {
    this.live(); this.context();
    if (!active()) throw new Error('Pairing not active');
    const result = await this.request<LabPeer>({ operation: 'Confirm', id: this.peer!.id, code: this.peer!.code });
    if (this.cancelled || !active()) { await this.request({ operation: 'Retire', id: this.peer!.id }); throw new Error('Pairing cancelled during confirmation'); }
    if (result.id !== this.peer!.id || !result.confirmed || !result.can_send || result.code !== this.peer!.code) throw new Error('MLS confirmation failed');
    this.completed = true;
  }
  async cancel() {
    if (this.cancelled || this.completed) return;
    this.cancelled = true;
    if (this.peer) await this.request({ operation: 'Retire', id: this.peer.id });
  }
}
