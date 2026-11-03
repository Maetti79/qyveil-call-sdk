import type { LabPeer } from './ratchet-lab';

type Request = (request: Record<string, unknown>) => Promise<unknown>;

/** Snapshot visible history, never retire the peer or reset replay/renewal state. */
export async function clearContactMessages(id: string, request: Request, canContinue = () => true) {
  if (!id || !canContinue()) throw new Error('Deletion unavailable');
  const result = await request({ operation: 'List' }) as { connections: LabPeer[] };
  const peer = result.connections.find(value => value.id === id);
  if (!peer || ![peer.pending, peer.archives].every(values =>
    Array.isArray(values) && values.every(value => typeof value === 'string'))) {
    throw new Error('Contact history unavailable');
  }
  // New arrivals after confirmation must not be swept into an unbounded loop.
  const messages = new Set([...peer.pending, ...peer.archives]);
  let deleted = 0;
  for (const message of messages) {
    if (!canContinue()) throw new Error('Deletion interrupted');
    // The normal request wrapper also removes this message's attachments.
    await request({ operation: 'DeleteMessage', id, message });
    deleted++;
  }
  return deleted;
}
