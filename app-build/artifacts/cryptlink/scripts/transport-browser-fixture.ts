import { peerSession } from '../lib/transport/peer-session';
import { sealControl, openControl } from '../lib/transport/secure-channel';
import { enqueueWeb, clearWeb, grantWeb, listWeb } from '../lib/transport/inbox-web';

// Browser-test entry only, bundled in generated-artifacts and injected by the
// tester. Not imported by the application or served as a production route.
export async function runTransportBrowserTest() {
  const wasmModule = '/ratchet-wasm/qyveil_lab.js';
  const { default: init, BrowserLab } = await import(/* @vite-ignore */ wasmModule);
  await init();
  const a = new BrowserLab(true), b = new BrowserLab(true);
  const request = (peer: any, body: object) => JSON.parse(peer.request(JSON.stringify(body)));
  const offer = request(a, { operation: 'Offer', production: true });
  const answer = request(b, { operation: 'Join', bundle: offer.bundle });
  const accepted = request(a, { operation: 'Answer', id: offer.id, bundle: answer.bundle });
  for (const peer of [a, b]) request(peer, { operation: 'Confirm', id: offer.id, code: accepted.code });
  const ea = request(a, { operation: 'TransportExport', id: offer.id });
  const eb = request(b, { operation: 'TransportExport', id: offer.id });
  if (ea.key !== eb.key) throw new Error('PQ exporter mismatch');
  const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
  const routing = sealControl(ea, 'routing', { address: 'verified-route' }, random(24));
  if (openControl(eb, 'routing', routing).address !== 'verified-route') throw new Error('Routing mismatch');
  let rejected = false;
  try { openControl({ ...eb, transcript: 'wrong-contact' }, 'routing', routing); } catch { rejected = true; }
  if (!rejected) throw new Error('Cross-contact routing accepted');
  const ca = { ...ea, local: { address: 'a'.repeat(64) }, remote: { address: 'b'.repeat(64) }, guard: 'f'.repeat(64) };
  const cb = { ...eb, local: ca.remote, remote: ca.local, guard: ca.guard };
  const callbacks: any[] = [];
  const relay = (index: number) => ({
    update: async () => {},
    signaling: async (_s: any, callback: any) => {
      callbacks[index] = callback;
      return { send: (payload: string) => queueMicrotask(() => callbacks[1 - index]?.(payload)), close: () => {} };
    },
  });
  const session = { id: '00000000-0000-0000-0000-000000000001', expiresAt: Date.now() + 35000, ttl: 35, iceServers: [] };
  await clearWeb(); await grantWeb(offer.id, ca.guard);
  const pa = new RTCPeerConnection(), pb = new RTCPeerConnection();
  const [sa, sb] = await Promise.all([
    peerSession({ contact: ca, session: { ...session, peer: cb.local.address }, client: relay(0) as any, pc: pa, random, live: () => true, commit: async () => {} }),
    peerSession({ contact: cb, session: { ...session, peer: ca.local.address }, client: relay(1) as any, pc: pb, random, live: () => true, commit: async packet => { await enqueueWeb(packet, cb.guard); } }),
  ]);
  try {
    const { packet } = request(a, { operation: 'Send', id: offer.id, operation_id: '1'.repeat(32), text: 'PQ WebRTC fixture', created_at: 1, reply_to: null });
    await sa.send(packet);
    await sa.send(packet);
    const rows = await listWeb();
    if (rows.length !== 1 || rows[0]!.packet !== packet) throw new Error('Not durably deduplicated');
    const imported = request(b, { operation: 'Import', packet: rows[0]!.packet });
    const contacts = request(b, { operation: 'List' }).connections;
    if (contacts[0].archives.length || contacts[0].pending.length !== 1) throw new Error('Automatic Read occurred');
    await clearWeb(offer.id);
    await grantWeb(offer.id, 'e'.repeat(64));
    let staleRejected = false;
    try { await enqueueWeb(packet, cb.guard); } catch { staleRejected = true; }
    if (!staleRejected || (await listWeb()).length) throw new Error('Late callback resurrected packet');
    return { pq: true, webrtc: pa.connectionState, durableAck: true, dedupe: true, retirementBarrier: true, readAutomatically: false, receipt: !!imported.receipt };
  } finally { sa.close(); sb.close(); a.free(); b.free(); await clearWeb(); }
}
