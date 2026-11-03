// Scoped encrypted-message send channel; payment JSON never enters the composer.
import { useEffect, useRef } from 'react';
import { parseChatPayment } from '@/lib/wallet/chat-payment';

type Sender = (text: string) => Promise<void>;
const senders = new Map<string, Set<Sender>>();

/** Exactly one currently open, unlocked conversation owns the send channel. */
export async function sendChatPayment(connection: string, text: string): Promise<void> {
  if (!parseChatPayment(text)) throw Error('INVALID_PAYMENT_REQUEST');
  const set = senders.get(connection);
  if (!set || set.size !== 1) throw Error('CONVERSATION_NOT_OPEN');
  await [...set][0](text);
}

export function useChatPaymentSender(connection: string | null | undefined, send: Sender) {
  const ref = useRef(send); ref.current = send;
  useEffect(() => {
    if (!connection) return;
    const listener: Sender = text => ref.current(text);
    const set = senders.get(connection) ?? new Set<Sender>();
    set.add(listener); senders.set(connection, set);
    return () => { set.delete(listener); if (!set.size) senders.delete(connection); };
  }, [connection]);
}
