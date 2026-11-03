import type { TransportSession } from '@workspace/transport-protocol';
import type { TransportContact } from './model';
import type { TransportClient } from './client';
import { openControl, sealControl, packetId, encode } from './secure-channel';
import { isImagePacket, parseImagePacket, wrapImage } from '../image-attachments/packet';
import { ImageBlockAssembler, imageBlock, IMAGE_BLOCK_BYTES } from '../image-attachments/blocks';
import { base64urlnopad } from '@scure/base';
import { callBus, type CallLink } from '../live-calls/bus';
import type { OnlineRenewal } from './online-renewal';
type SendProgress = (percent: number) => void;
type Peer = { send(packet: string, progress?: SendProgress): Promise<void>; close(): void; isClosed(): boolean;
  renewal?: { tick(): void } };

/** DTLS fingerprints arrive only inside contact-authenticated encrypted SDP.
 * Both fresh challenges, both routing addresses and server session are bound.
 * Receiving never opens MLS messages: only commit(packet) can acknowledge them.
 */
export async function peerSession(options: {
  contact: TransportContact; session: TransportSession; client: TransportClient;
  pc: RTCPeerConnection; random: (n: number) => Uint8Array;
  commit: (packet: string) => Promise<void>; live: () => boolean;
  renewal?: OnlineRenewal;
}): Promise<Peer> {
  const { contact: c, session: s, client, pc, random, commit, live } = options;
  const challenge = encode(random(24));
  let renewal: ReturnType<OnlineRenewal> | undefined, remoteRenewal = false;
  let callLink: CallLink | undefined;
  let remoteChallenge = '', closed = false, started = false, channel: RTCDataChannel | undefined;
  let serial = Promise.resolve(), signaling: Awaited<ReturnType<TransportClient['signaling']>> | undefined;
  let resolveReady!: (v: Peer) => void;
  let rejectReady!: (e: Error) => void;
  const ready = new Promise<Peer>((a, b) => { resolveReady = a; rejectReady = b; });
  const pending = new Map<string, { resolve(): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }>();
  const seen = new Set<string>();
  let localSent = false;
  let image: { assembler: ImageBlockAssembler; packet: string; digest: string; id: string; until: number } | undefined;
  const candidates: RTCIceCandidateInit[] = [];
  const alive = () => !closed && live() && Date.now() < s.expiresAt;
  const close = (reason?: unknown) => {
    if (closed) return;
    closed = true; clearInterval(helloTimer); clearTimeout(deadline); signaling?.close(); channel?.close(); pc.close();
    renewal?.close();
    if (callLink) callBus.close(callLink);
    rejectReady(new Error(`Transport session closed${reason instanceof Error ? `: ${reason.message}` : ''} (ICE ${pc.iceConnectionState}, signaling ${pc.signalingState})`));
    for (const p of pending.values()) { clearTimeout(p.timer); p.reject(new Error('Transport receipt missing')); }
    pending.clear();
    image?.assembler.clear(); image = undefined;
  };
  const sendControl = (value: unknown) => {
    if (!alive()) throw new Error('Transport session expired');
    signaling?.send(sealControl(c, `signal:${s.id}`, value, random(24)));
  };
  const frame = (value: object) => JSON.stringify({ ...value, session: s.id, from: challenge, to: remoteChallenge });
  function attach(dc: RTCDataChannel) {
    if (channel || dc.label !== 'qyveil-ciphertext-v1' || dc.ordered !== true) { dc.close(); close(); return; }
    channel = dc;
    dc.binaryType = 'arraybuffer';
    dc.onclose = close; dc.onerror = close;
    dc.onopen = () => {
      if (!alive() || !remoteChallenge) { close(); return; }
      callLink = {
        connection: c.connection, session: s.id, own: c.own, peer: c.peer,
        iceServers: s.iceServers,
        send(value) {
          if (!alive() || dc.readyState !== 'open') throw Error('Call signaling unavailable');
          dc.send(frame({ kind: 'call-control',
            payload: sealControl(c, `call:${s.id}`, value, random(24)) }));
        },
      };
      callBus.open(callLink);
      const peer: Peer = { close, isClosed: () => closed, send: (packet, progress) => new Promise((resolve, reject) => {
        // Progress is local channel handoff only, never a delivery receipt.
        const report = (percent: number) => { try { progress?.(percent); } catch { /* UI observers cannot interrupt transport. */ } };
        const picture = isImagePacket(packet) ? parseImagePacket(packet) : undefined;
        if (!alive() || dc.readyState !== 'open' || dc.bufferedAmount > 65536 || (!picture && packet.length > 24576)) {
          reject(new Error('Data channel unavailable')); return;
        }
        const id = packetId(picture ? picture.packet : packet);
        if (pending.has(id)) { reject(new Error('Packet already sending')); return; }
        const timer = setTimeout(() => close(new Error('Receipt timed out')), picture ? 60000 : 15000);
        pending.set(id, { resolve, reject, timer });
        report(0);
        if (!picture) {
          try { dc.send(frame({ kind: 'packet', id, packet })); report(100); } catch (error) { close(error); }
        } else {
          void (async () => {
            const bytes = base64urlnopad.decode(picture.image);
            try {
              dc.send(frame({ kind: 'image-start', id, packet: picture.packet, digest: picture.digest, size: bytes.length }));
              for (let i = 0; i < Math.ceil(bytes.length / IMAGE_BLOCK_BYTES); i++) {
                while (alive() && dc.bufferedAmount > 32768) await new Promise(r => setTimeout(r, 20));
                if (!alive() || dc.readyState !== 'open') throw new Error('Image transfer interrupted');
                const block = imageBlock(bytes, i);
                dc.send(block.buffer as ArrayBuffer);
                report(Math.floor(Math.min(bytes.length, (i + 1) * IMAGE_BLOCK_BYTES) * 100 / bytes.length));
              }
            } finally { bytes.fill(0); }
          })().catch(close);
        }
      }) };
      if (options.renewal && remoteRenewal) {
        renewal = options.renewal({
          busy: () => pending.size > 0 || !!image || dc.bufferedAmount > 0,
          packet: packet => peer.send(packet), fault: close,
          send: value => {
            if (!alive() || dc.readyState !== 'open') throw Error('Renewal channel closed');
            dc.send(frame({ kind: 'renewal-control',
              payload: sealControl(c, `renewal:${s.id}`, value, random(24)) }));
          },
        });
        peer.renewal = renewal; renewal.tick();
      }
      resolveReady(peer);
    };
    let incoming = Promise.resolve();
    dc.onmessage = event => {
      incoming = incoming.then(async () => {
        if (event.data instanceof ArrayBuffer) {
          if (!alive() || !image || Date.now() > image.until) throw new Error('Unexpected image block');
          image.assembler.accept(new Uint8Array(event.data));
          if (!image.assembler.missing().length) {
            const finished = image; image = undefined;
            const bytes = finished.assembler.finish();
            try { await commit(wrapImage(finished.packet, base64urlnopad.encode(bytes), finished.digest)); }
            finally { bytes.fill(0); }
            if (!alive()) throw new Error('Retired image transfer');
            dc.send(frame({ kind: 'stored', id: finished.id }));
          }
          return;
        }
        if (!alive() || typeof event.data !== 'string' || event.data.length > 30000) throw new Error('Invalid data frame');
        const value = JSON.parse(event.data);
        if (value.session !== s.id || value.from !== remoteChallenge || value.to !== challenge) throw new Error('Unbound frame');
        if (value.kind === 'call-control') {
          if (!callLink || typeof value.payload !== 'string') throw Error('Invalid call control');
          callBus.receive(callLink, openControl(c, `call:${s.id}`, value.payload));
          return;
        }
        if (value.kind === 'renewal-control') {
          if (!renewal || typeof value.payload !== 'string') throw Error('Unnegotiated renewal control');
          // Do not await here: an outgoing packet waits for stored frames on
          // this same ordered receive chain.
          renewal.receive(openControl(c, `renewal:${s.id}`, value.payload));
          return;
        }
        if (value.kind === 'image-start') {
          if (image || typeof value.packet !== 'string' || value.packet.length > 24576 ||
              value.id !== packetId(value.packet) || JSON.parse(value.packet).connection !== c.connection ||
              typeof value.digest !== 'string' || !/^[A-Za-z0-9_-]{64}$/.test(value.digest)) throw new Error('Invalid image transfer');
          image = { assembler: new ImageBlockAssembler(value.size), packet: value.packet,
            digest: value.digest, id: value.id, until: Date.now() + 45000 };
        } else if (value.kind === 'stored') {
          const p = pending.get(value.id);
          if (p) { pending.delete(value.id); clearTimeout(p.timer); p.resolve(); }
        } else if (value.kind === 'packet' && typeof value.packet === 'string' && value.id === packetId(value.packet)) {
          const outer = JSON.parse(value.packet);
          if (outer.connection !== c.connection) throw new Error('Wrong contact packet');
          await commit(value.packet);
          if (!alive()) throw new Error('Retired during receipt');
          dc.send(frame({ kind: 'stored', id: value.id }));
        } else throw new Error('Invalid packet frame');
      }).catch(close);
    };
  }
  pc.ondatachannel = e => attach(e.channel);
  pc.onconnectionstatechange = () => { if (['failed', 'closed'].includes(pc.connectionState)) close(); };
  // A network handover needs a fresh authenticated session, not an idle queue
  // tied to the old ICE path. Do not wait for the server session's expiry.
  pc.oniceconnectionstatechange = () => {
    if (['disconnected', 'failed', 'closed'].includes(pc.iceConnectionState)) close();
  };
  // Trickle ICE is encrypted and bound to the same two fresh challenges as SDP.
  // Waiting for "complete" can stall indefinitely on multihomed/mobile hosts.
  pc.onicecandidate = event => {
    if (!event.candidate) return;
    const candidate = event.candidate.toJSON();
    if (!localSent) { if (candidates.length < 32) candidates.push(candidate); else close(); return; }
    try { sendControl({ kind: 'candidate', from: challenge, to: remoteChallenge,
      sender: c.local.address, recipient: c.remote!.address, candidate }); } catch { close(); }
  };
  async function local(type: 'offer' | 'answer') {
    await pc.setLocalDescription(type === 'offer' ? await pc.createOffer() : await pc.createAnswer());
    const sdp = pc.localDescription?.sdp;
    if (!sdp || !alive()) throw new Error('No authenticated SDP');
    sendControl({ kind: type, from: challenge, to: remoteChallenge, sender: c.local.address,
      recipient: c.remote!.address, sdp, fingerprints: fingerprints(sdp) });
    localSent = true;
    for (const candidate of candidates.splice(0)) sendControl({ kind: 'candidate',
      from: challenge, to: remoteChallenge, sender: c.local.address, recipient: c.remote!.address, candidate });
  }
  async function receive(payload: string) {
    if (!alive() || seen.has(payload)) return;
    if (seen.size >= 256) throw new Error('Signal quota');
    const value = openControl(c, `signal:${s.id}`, payload);
    seen.add(payload);
    if (value.sender !== c.remote!.address || value.recipient !== c.local.address
      || typeof value.from !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(value.from)) throw new Error('Wrong signaling participant');
    if (value.kind === 'hello') {
      remoteRenewal = value.renewal === 1;
      if (remoteChallenge && remoteChallenge !== value.from) throw new Error('Session challenge changed');
      remoteChallenge = value.from;
      if (!started && c.local.address < c.remote!.address) {
        sendControl({ kind: 'hello', from: challenge, sender: c.local.address, recipient: c.remote!.address,
          ...(options.renewal ? { renewal: 1 } : {}) });
        started = true; attach(pc.createDataChannel('qyveil-ciphertext-v1', { ordered: true }));
        await local('offer');
      }
    } else {
      if (value.from !== remoteChallenge || value.to !== challenge) throw new Error('Unbound challenge');
      if (value.kind === 'candidate') {
        if (!pc.remoteDescription || !value.candidate || typeof value.candidate !== 'object') throw new Error('Unexpected candidate');
        await pc.addIceCandidate(value.candidate as RTCIceCandidateInit); return;
      }
      if (typeof value.sdp !== 'string'
        || JSON.stringify(value.fingerprints) !== JSON.stringify(fingerprints(value.sdp))) throw new Error('Unbound SDP');
      if (value.kind === 'offer' && c.local.address > c.remote!.address && !started) {
        started = true; await pc.setRemoteDescription({ type: 'offer', sdp: value.sdp }); await local('answer');
      } else if (value.kind === 'answer' && c.local.address < c.remote!.address && pc.signalingState === 'have-local-offer') {
        await pc.setRemoteDescription({ type: 'answer', sdp: value.sdp });
      } else throw new Error('Unexpected SDP');
    }
  }
  const helloTimer = setInterval(() => {
    if (!alive()) { close(); return; }
    try { sendControl({ kind: 'hello', from: challenge, sender: c.local.address, recipient: c.remote!.address,
      ...(options.renewal ? { renewal: 1 } : {}) }); } catch { close(); }
  }, 1000);
  const deadline = setTimeout(close, Math.max(0, s.expiresAt - Date.now()));
  try {
    signaling = await client.signaling(s, payload => { serial = serial.then(() => receive(payload)).catch(close); }, close);
    await client.update(s.id, 'ready');
  } catch { close(); }
  return ready;
}
function fingerprints(sdp: string): string[] {
  if (sdp.length > 7500 || sdp.includes('\0')) throw new Error('Invalid SDP');
  const found = [...sdp.matchAll(/^a=fingerprint:sha-256 ((?:[A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2})\r?$/gm)].map(m => m[1]!.toUpperCase());
  if (!found.length) throw new Error('SHA-256 DTLS fingerprint required');
  return [...new Set(found)].sort();
}
