import type { LabPeer } from './ratchet-lab';

type ReadState = Pick<LabPeer, 'pending' | 'outbox'>;

// Engine-owned pending receipts are unread; never create a separate read ledger.
export function isUnreadMessage(peer: ReadState, message: string, visible = false): boolean {
  return !visible && peer.pending.includes(message) && !peer.outbox.includes(message);
}

export function unreadMessageCount(peer: ReadState): number {
  return new Set(peer.pending.filter(message => isUnreadMessage(peer, message))).size;
}

export function unreadDescription(count: number, english: boolean): string {
  return english
    ? `${count} unread ${count === 1 ? 'message' : 'messages'}`
    : `${count} ${count === 1 ? 'ungelesene Nachricht' : 'ungelesene Nachrichten'}`;
}
