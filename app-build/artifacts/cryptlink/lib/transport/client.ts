import type { TransportSubscription } from '@workspace/api-client-react';
import {
  ADDRESS_PATTERN, UUID_PATTERN, TRANSPORT_PREFIX, SIGNALING_PATH, assertEncoded,
  parseIdentity, parseSession, proofHeaders, record, type DeviceIdentity, type TransportSession,
} from '@workspace/transport-protocol';
import type { TransportCredentials } from './credentials-types';

export class TransportClientError extends Error {
  constructor(public readonly status: number) { super('Transport request failed'); }
}

/**
 * Signed device API, NOT a contact-authenticated message sender.
 * Callers must establish QR/MLS routing binding and local consent separately.
 * No request retries here: every retry must obtain a fresh proof/nonce and
 * re-check consent. No response from this class means message delivery/read.
 */
export class TransportClient {
  private stopped = false;
  private requests = new Set<AbortController>();
  private sockets = new Set<WebSocket>();
  readonly origin: string;

  constructor(origin: string, private readonly credentials: TransportCredentials,
    private readonly identity: DeviceIdentity,
    // Require an explicit, streaming Fetch implementation. React Native's
    // legacy fetch lacks response.body/getReader and must not be used here.
    private readonly fetcher: typeof fetch,
    private readonly socketFactory: (url: string) => WebSocket = url => new WebSocket(url)) {
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/')
      throw new Error('An explicit HTTPS transport origin is required');
    this.origin = url.origin;
    parseIdentity(identity);
  }

  /** Cancels this client's in-flight work. Not a persistent retirement barrier. */
  stop(): void {
    this.stopped = true;
    for (const request of this.requests) request.abort();
    for (const socket of this.sockets) socket.close();
    this.requests.clear();
    this.sockets.clear();
  }

  private async active(): Promise<void> {
    if (this.stopped) throw new Error('Transport client stopped');
    const current = await this.credentials.current();
    if (this.stopped || current?.publicKey !== this.identity.publicKey || current.address !== this.identity.address)
      throw new Error('Transport identity changed');
  }

  private async request(path: string, body: unknown = {}, method = 'POST'): Promise<Record<string, unknown>> {
    await this.active();
    const target = `${TRANSPORT_PREFIX}${path}`;
    // Serialize ONCE: signature and network must use identical bytes.
    const text = JSON.stringify(body);
    const proof = await this.credentials.proof(this.identity, method, target, text);
    await this.active();
    const controller = new AbortController();
    this.requests.add(controller);
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await this.fetcher(this.origin + target, {
        method, body: text, signal: controller.signal, redirect: 'error', credentials: 'omit',
        cache: 'no-store', headers: { 'Content-Type': 'application/json', ...proofHeaders(proof) },
      });
      if (!response.ok) throw new TransportClientError(response.status);
      // Bounded reads, including chunked bodies. Never log server error content.
      const reader = response.body?.getReader();
      if (!reader) throw new Error('Empty transport response');
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.byteLength;
          if (size > 65_536) { await reader.cancel(); throw new Error('Transport response too large'); }
          chunks.push(part.value);
        }
      } finally { reader.releaseLock(); }
      await this.active();
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      return record(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
    } finally {
      clearTimeout(timeout);
      this.requests.delete(controller);
    }
  }

  async register(): Promise<void> {
    const result = await this.request('/devices/register', { publicKey: this.identity.publicKey });
    if (result.registered !== true) throw new Error('Transport registration not confirmed');
  }
  async subscription(subscription: TransportSubscription): Promise<void> {
    const result = await this.request('/devices/push-subscription', subscription, 'PUT');
    if (result.enabled !== (subscription.platform !== 'disabled')) throw new Error('Subscription update not confirmed');
  }
  async permission(peer: string, allowed: boolean): Promise<void> {
    if (!ADDRESS_PATTERN.test(peer) || peer === this.identity.address) throw new Error('Invalid peer');
    const result = await this.request('/contacts/permission', { peer, allowed }, 'PUT');
    if (result.allowed !== allowed) throw new Error('Permission update not confirmed');
  }
  async exchangeRouting(input: { slot: string; readSlot: string; payload: string; peer?: string }) {
    const result = await this.request('/contacts/rendezvous', input);
    if (typeof result.peerReady !== 'boolean' || (result.payload !== null
      && (typeof result.payload !== 'string' || result.payload.length > 7000
        || !/^[A-Za-z0-9_-]{40,7000}$/.test(result.payload)))) throw new Error('Invalid routing response');
    return { payload: result.payload as string | null, peerReady: result.peerReady };
  }
  async createTransfer(peer: string): Promise<TransportSession> {
    if (!ADDRESS_PATTERN.test(peer) || peer === this.identity.address) throw new Error('Invalid peer');
    const result = await this.request('/transfers', { peer });
    const session = parseSession(result);
    if (session.peer !== peer || result.deliveryConfirmed !== false || typeof result.pushAttempted !== 'boolean')
      throw new Error('Invalid transfer response');
    return session;
  }
  async ring(peer: string, call: {callId: string; mode: 'audio'|'video'; expires: number}): Promise<void> {
    if (!ADDRESS_PATTERN.test(peer) || peer === this.identity.address) throw new Error('Invalid peer');
    const result = await this.request('/calls', {peer,...call});
    if (result.callId !== call.callId || result.ringAccepted !== true || result.deliveryConfirmed !== false)
      throw new Error('Invalid call response');
  }
  async endCall(id: string): Promise<void> {
    if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('Invalid call');
    const result = await this.request(`/calls/${id}/end`);
    if (result.ended !== true) throw new Error('Call end not confirmed');
  }
  async callStatus(id: string): Promise<boolean> {
    if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('Invalid call');
    const result = await this.request(`/calls/${id}/status`);
    if (result.callId !== id || typeof result.pending !== 'boolean') throw new Error('Invalid call status');
    return result.pending;
  }
  async pending(): Promise<TransportSession[]> {
    const result = await this.request('/transfers/pending');
    if (!Array.isArray(result.sessions) || result.sessions.length > 32) throw new Error('Invalid pending sessions');
    return result.sessions.map(s => parseSession(s));
  }
  async update(session: string, action: 'ready' | 'complete' | 'cancel'): Promise<void> {
    if (!UUID_PATTERN.test(session) || !['ready', 'complete', 'cancel'].includes(action)) throw new Error('Invalid session action');
    const result = await this.request(`/transfers/${session}/${action}`);
    if (result.updated !== true || result.deliveryConfirmed !== false) throw new Error('Session update not confirmed');
  }
  async revoke(): Promise<void> {
    const result = await this.request('/devices/revoke');
    if (result.revoked !== true) throw new Error('Revocation not confirmed');
    this.stop();
    // Deliberately not automatic erase: local reset must work offline and be
    // coordinated with durable retirement barriers independently of the server.
  }

  /**
   * Authenticates this installation to the relay. Payload encryption and peer
   * authentication are the upper layer's responsibility; no SDP/plaintext API.
   * One session per socket, with expiry and participant checks.
   */
  async signaling(session: TransportSession, onSignal: (payload: string) => void,
    onClose: () => void): Promise<{ send(payload: string): void; close(): void }> {
    parseSession(session);
    if (session.peer === this.identity.address) throw new Error('Invalid signaling peer');
    await this.active();
    parseSession(session); // Keychain/IndexedDB reads may cross the expiry.
    const ws = this.socketFactory(this.origin.replace(/^https:/, 'wss:') + SIGNALING_PATH);
    this.sockets.add(ws);
    return new Promise((resolve, reject) => {
      let state: 'challenge' | 'proof' | 'authenticated' | 'closed' = 'challenge';
      const close = () => { ws.close(); };
      const fail = () => { reject(new Error('Transport signaling closed')); close(); };
      const authTimeout = setTimeout(fail, 5000);
      const expiry = setTimeout(close, Math.max(0, session.expiresAt - Date.now()));
      ws.onclose = () => {
        const wasReady = state === 'authenticated';
        state = 'closed';
        clearTimeout(authTimeout); clearTimeout(expiry); this.sockets.delete(ws);
        reject(new Error('Transport signaling closed'));
        if (wasReady) onClose();
      };
      ws.onerror = fail;
      ws.onmessage = event => { void (async () => {
        try {
          if (typeof event.data !== 'string' || event.data.length > 16384) throw new Error('Invalid signal');
          const frame = record(JSON.parse(event.data));
          if (state === 'challenge' && frame.kind === 'challenge') {
            assertEncoded(frame.challenge, 32);
            state = 'proof';
            const proof = await this.credentials.proof(this.identity, 'WSS', SIGNALING_PATH, frame.challenge);
            await this.active();
            if (state !== 'proof' || ws.readyState !== 1 || Date.now() >= session.expiresAt) throw new Error('Socket closed');
            ws.send(JSON.stringify({ kind: 'authenticate', proof }));
          } else if (state === 'proof' && frame.kind === 'authenticated') {
            if (Date.now() >= session.expiresAt) throw new Error('Session expired');
            state = 'authenticated'; clearTimeout(authTimeout);
            resolve({
              send: payload => {
                if (this.stopped || state !== 'authenticated' || ws.readyState !== 1
                  || Date.now() >= session.expiresAt || ws.bufferedAmount >= 65536
                  || !opaque(payload)) throw new Error('Signaling unavailable');
                ws.send(JSON.stringify({ kind: 'signal', session: session.id, payload }));
              },
              close,
            });
          } else if (state === 'authenticated' && frame.kind === 'signal'
            && frame.session === session.id && frame.from === session.peer
            && typeof frame.payload === 'string' && opaque(frame.payload)) {
            await this.active();
            if (state !== 'authenticated' || Date.now() >= session.expiresAt) throw new Error('Session expired');
            onSignal(frame.payload);
          } else { throw new Error('Invalid signaling state'); }
        } catch { fail(); }
      })(); };
    });
  }
}
function opaque(value: string): boolean {
  if (value.length < 1 || value.length > 14000 || value.length % 4 === 1) return false;
  try { assertEncoded(value, Math.floor(value.length * 3 / 4)); return true; } catch { return false; }
}
