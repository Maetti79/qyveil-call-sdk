import type { LabPeer } from './ratchet-lab';

type Request = <T>(request: Record<string, unknown>) => Promise<T>;
export type CameraPairing = {
  raw: string;
  kind: 'offer' | 'answer';
  id?: string;
  production: boolean;
};

/**
 * Only the foreground, user-opened camera scanner may call this.
 * Camera provenance is a UI trust boundary, not a cryptographic assertion:
 * users must scan the other person's device directly, not forwarded images.
 * The engine still verifies signatures, domain and transcript before confirmation.
 */
export async function acceptScannedPairing(input: CameraPairing, request: Request): Promise<LabPeer> {
  if (input.raw.length > 24576) throw new Error('Pairing QR too large');
  const bundle = JSON.parse(input.raw);
  const domain = input.production ? 'qyveil-messages-mls3' : 'qyveil-isolated-test-olm2';
  if (!bundle || bundle.domain !== domain || bundle.version !== (input.production ? 3 : 2) || bundle.role !== input.kind
    || typeof bundle.connection !== 'string' || !/^[a-f0-9]{32}$/.test(bundle.connection)) {
    throw new Error('Wrong pairing QR or mode');
  }
  if (input.kind === 'answer' && (!input.id || input.id !== bundle.connection)) {
    throw new Error('Answer belongs to another connection');
  }
  // Do not reserialize: the engine must see duplicate/unknown JSON fields itself.
  const peer = await request<LabPeer>(input.kind === 'offer'
    ? { operation: 'Join', bundle: input.raw }
    : { operation: 'Answer', id: input.id, bundle: input.raw });
  if (peer.id !== bundle.connection || peer.role !== (input.kind === 'offer' ? 'answer' : 'offer')
    || !peer.code || !(input.production ? /^(?:[a-f0-9]{4}-){23}[a-f0-9]{4}$/ : /^(?:[a-f0-9]{4}-){5}[a-f0-9]{4}$/).test(peer.code)) {
    throw new Error('Pairing engine returned an invalid result');
  }
  // Failure here leaves the connection unconfirmed. Never silently reset keys.
  const confirmed = await request<LabPeer>({ operation: 'Confirm', id: peer.id, code: peer.code });
  if (confirmed.id !== peer.id || confirmed.confirmed !== true) {
    throw new Error('Pairing was not confirmed');
  }
  return confirmed;
}