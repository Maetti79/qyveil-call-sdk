import { PrototypeVerification, type Role } from './verification';
import type { ContactPairing } from './contact-pairing';
import type { Snapshot } from './api';

export type PrototypeViewState = {
  phase: 'choice' | 'waiting' | 'verify' | 'complete' | 'error';
  role: Role | null; invitation: string; tan: string; remainingSeconds: number;
  attemptsLeft: number; busy: boolean; error: string; ownConfirmed: boolean;
};
type Request = (input: Record<string, unknown>, signal?: AbortSignal) => Promise<Snapshot>;
type Credentials = { id: string; token: string };
export const INITIAL_PROTOTYPE_STATE: PrototypeViewState = {
  phase: 'choice', role: null, invitation: '', tan: '', remainingSeconds: 300,
  attemptsLeft: 3, busy: false, error: '', ownConfirmed: false,
};

/** In-memory experiment only. No import, persistence, engine or contact API. */
export class PrototypeSession {
  state = { ...INITIAL_PROTOTYPE_STATE };
  private credentials?: Credentials;
  private proof?: PrototypeVerification;
  private peerCommitment?: string;
  private deadline = 0;
  private wallDeadline = 0;
  private attempts = 0;
  private disposed = false;
  private abort = new AbortController();
  private localConfirmed = false;
  private active = true;
  constructor(private request: Request, private random: () => Uint8Array,
    private notify: (state: PrototypeViewState) => void,
    private clock = () => performance.now(), private wall = () => Date.now(),
    private contacts?: ContactPairing) {}
  setActive(value: boolean) { this.active = value; }
  private set(patch: Partial<PrototypeViewState>) {
    if (!this.disposed) { this.state = { ...this.state, ...patch }; this.notify({ ...this.state }); }
  }
  private fail(error: string) {
    if (this.state.phase === 'complete' || this.disposed) return;
    this.cancelRemote(); this.cleanupContact(); this.proof?.destroy(); this.abort.abort();
    this.set({ phase: 'error', error, tan: '', busy: false });
  }
  private cancelRemote() {
    if (this.credentials) void this.request({ action: 'cancel', ...this.credentials }).catch(() => undefined);
  }
  private cleanupContact() {
    void this.contacts?.cancel().catch(() => this.set({ error: 'cleanup' }));
  }
  private remaining() {
    return Math.min(this.deadline - this.clock(), this.wallDeadline - this.wall());
  }
  private async call(action: string, body: Record<string, unknown> = {}) {
    const s = await this.request({ action, ...this.credentials, ...body }, this.abort.signal);
    if (this.disposed || this.abort.signal.aborted) throw new Error('cancelled');
    if (this.credentials && (s.id !== this.credentials.id || s.role !== this.state.role)) throw new Error('binding');
    if (s.closed || s.mode !== (this.contacts ? 'contacts-v1' : undefined)) throw new Error('closed or incompatible mode');
    if (this.credentials) {
      this.deadline = Math.min(this.deadline, this.clock() + s.remainingMs);
      this.wallDeadline = Math.min(this.wallDeadline, this.wall() + s.remainingMs);
      if (this.remaining() <= 0) throw new Error('expired');
    }
    return s;
  }
  async start(code?: string) {
    if (!this.active || this.disposed || this.state.busy || this.state.phase !== 'choice') return;
    this.set({ busy: true, error: '' });
    try {
      const started = this.clock(), wallStarted = this.wall();
      const s = await this.call(code === undefined ? 'create' : 'join', {
        ...(code === undefined ? {} : { code }), ...(this.contacts ? { mode: 'contacts-v1' } : {}),
      });
      if (!s.token || s.role !== (code === undefined ? 'a' : 'b') || (s.role === 'a' && !s.code)) throw new Error('binding');
      this.credentials = { id: s.id, token: s.token };
      this.deadline = Math.min(started + 300_000, this.clock() + s.remainingMs);
      this.wallDeadline = Math.min(wallStarted + 300_000, this.wall() + s.remainingMs);
      if (this.remaining() <= 0) throw new Error('expired');
      const privateKey = this.random(), nonce = this.random();
      try { this.proof = new PrototypeVerification(s.id, s.role, privateKey, nonce); }
      finally { privateKey.fill(0); nonce.fill(0); }
      this.set({ phase: 'waiting', role: s.role, invitation: s.code ?? '',
        remainingSeconds: Math.ceil(s.remainingMs / 1000) });
      await this.advance(await this.call('commit', { commitment: this.proof.commitment }));
    } catch { this.fail('start'); }
    finally { this.set({ busy: false }); }
  }
  private async advance(s: Snapshot) {
    if (!this.active) return;
    if (!this.proof || !this.state.role) throw new Error('state');
    const own = s[this.state.role], other = s[this.state.role === 'a' ? 'b' : 'a'];
    if (!own || own.commitment !== this.proof.commitment) throw new Error('own commitment');
    if (own.attempts !== this.attempts) throw new Error('attempt rollback');
    if (!other?.commitment) return;
    if (this.peerCommitment && this.peerCommitment !== other.commitment) throw new Error('changed commitment');
    this.peerCommitment = other.commitment;
    if (!own.reveal) {
      s = await this.call('reveal', this.proof.reveal);
    } else if (own.reveal.publicKey !== this.proof.reveal.publicKey || own.reveal.nonce !== this.proof.reveal.nonce) {
      throw new Error('own reveal changed');
    }
    const peer = s[this.state.role === 'a' ? 'b' : 'a'];
    if (!peer?.reveal) return;
    if (peer.commitment !== this.peerCommitment) throw new Error('changed commitment');
    this.proof.accept(peer.reveal, this.peerCommitment);
    if (this.contacts) {
      if (!(await this.pairContacts(s))) return;
      if (!this.active || this.disposed) return;
    }
    this.set({ phase: 'verify', tan: this.proof.tan(this.state.role) });
    if (this.localConfirmed && peer.confirmation) {
      if (!this.proof.checkConfirmation(peer.confirmation, this.state.role === 'a' ? 'b' : 'a')) throw new Error('invalid confirmation');
      if (this.contacts) {
        if (!this.active || this.remaining() <= 0) throw new Error('expired or inactive');
        await this.contacts.confirm(() => this.active && !this.disposed && this.remaining() > 0);
      }
      this.set({ phase: 'complete', tan: '', invitation: '', ownConfirmed: true });
      this.proof.destroy();
    }
  }
  private ownPayload = '';
  private peerPayload = '';
  private contactBound = false;
  private async pairContacts(s: Snapshot) {
    if (this.contactBound) {
      const role = this.state.role!;
      if (s[role]?.payload !== this.ownPayload || s[role === 'a' ? 'b' : 'a']?.payload !== this.peerPayload) throw new Error('MLS payload changed');
      return true;
    }
    const role = this.state.role!, other = s[role === 'a' ? 'b' : 'a'];
    if (this.ownPayload && s[role]?.payload !== this.ownPayload) throw new Error('Own MLS payload changed');
    if (this.peerPayload && other?.payload !== this.peerPayload) throw new Error('Peer MLS payload changed');
    if (role === 'a' && !this.ownPayload) {
      const raw = await this.contacts!.offer();
      if (this.disposed || !this.active || this.remaining() <= 0) throw new Error('Pairing cancelled');
      const nonce = this.random();
      try {
        if (nonce.length !== 32) throw new Error('Invalid secure randomness');
        this.ownPayload = this.proof!.sealPayload(raw, nonce.slice(0, 12));
      }
      finally { nonce.fill(0); }
      s = await this.call('payload', { payload: this.ownPayload });
    }
    const incoming = s[role === 'a' ? 'b' : 'a']?.payload;
    if (!incoming) return false;
    this.peerPayload = incoming;
    const raw = this.proof!.openPayload(incoming);
    if (role === 'b' && !this.ownPayload) {
      const answer = await this.contacts!.join(raw);
      if (this.disposed || !this.active || this.remaining() <= 0) throw new Error('Pairing cancelled');
      const nonce = this.random();
      try {
        if (nonce.length !== 32) throw new Error('Invalid secure randomness');
        this.ownPayload = this.proof!.sealPayload(answer, nonce.slice(0, 12));
      }
      finally { nonce.fill(0); }
      await this.call('payload', { payload: this.ownPayload });
    } else if (role === 'a') await this.contacts!.accept(raw);
    const context = this.contacts!.context();
    this.proof!.bindPairing(context.offer, context.answer, context.code);
    this.contactBound = true;
    return true;
  }
  async tick() {
    if (!this.active || !this.credentials || this.disposed || ['choice', 'complete', 'error'].includes(this.state.phase)) return;
    const left = this.remaining();
    this.set({ remainingSeconds: Math.max(0, Math.ceil(left / 1000)) });
    if (left <= 0) { this.fail('expired'); return; }
    if (this.state.busy) return;
    this.set({ busy: true });
    try { await this.advance(await this.call('poll')); }
    catch { this.fail('exchange'); }
    finally { this.set({ busy: false }); }
  }
  async verify(value: string) {
    if (!this.active || this.disposed || this.state.busy || this.state.phase !== 'verify' || this.localConfirmed || !this.proof || !this.state.role) return;
    if (this.remaining() <= 0) { this.fail('expired'); return; }
    this.set({ busy: true, error: '' });
    try {
      const otherRole = this.state.role === 'a' ? 'b' : 'a';
      const matched = value === this.proof.tan(otherRole);
      this.attempts++;
      this.set({ attemptsLeft: 3 - this.attempts });
      const s = await this.call('attempt', { attempt: this.attempts,
        ...(matched ? { confirmation: this.proof.confirmation(this.state.role) } : {}) });
      if (matched) {
        this.localConfirmed = true;
        this.set({ ownConfirmed: true, error: '' });
        await this.advance(s);
      } else if (this.attempts >= 3) this.fail('attempts');
      else this.set({ error: 'mismatch' });
    } catch { this.fail(this.attempts >= 3 ? 'attempts' : 'exchange'); }
    finally { this.set({ busy: false }); }
  }
  dispose() {
    if (this.disposed) return;
    // A completed participant leaves its confirmation available to the peer
    // until expiry; cancellation must not erase the other's final receipt.
    if (this.state.phase !== 'complete') this.cancelRemote();
    if (this.state.phase !== 'complete') this.cleanupContact();
    this.disposed = true; this.abort.abort(); this.proof?.destroy();
    this.credentials = undefined; this.peerCommitment = undefined;
    this.state = { ...INITIAL_PROTOTYPE_STATE };
  }
}
