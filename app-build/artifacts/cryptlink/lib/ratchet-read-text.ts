import { messageDateTime } from './message-time';

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Authenticated metadata only; never recover it by splitting user text. */
export function ratchetReadDetails(payload: unknown, english: boolean): string {
  ratchetReadText(payload, english); // Retain the same engine-result validation.
  if (!record(payload)) throw new Error('Invalid message result');
  if (payload.kind === 'key-update') return english ? 'Session-key renewal' : 'Sitzungsschlüsselerneuerung';
  const metadata = payload.metadata;
  if (!record(metadata)) throw new Error('Invalid message metadata');
  return `ID: ${payload.id}\n${english ? 'Sender time' : 'Absenderzeit'}: ${messageDateTime(metadata.created_at, english)}`
    + (metadata.reply_to ? `\n${english ? 'Reply to' : 'Antwort auf'}: ${metadata.reply_to}` : '');
}

// Engine-generated renewal notices are authenticated control events, not
// application messages with a sender timestamp. Used by BOTH privacy readers.
export function ratchetReadText(payload: unknown, english: boolean): string {
  if (!record(payload) || typeof payload.text !== 'string' || !payload.text || payload.text.length > 4096) {
    throw new Error('Invalid read result');
  }
  if (payload.kind === 'key-update') {
    return `${english ? 'Session-key renewal' : 'Sitzungsschlüsselerneuerung'}\n\n${payload.text}`;
  }
  const metadata = payload.metadata;
  if (typeof payload.id !== 'string' || !record(metadata) || !Number.isSafeInteger(metadata.created_at)
    || (metadata.reply_to != null && typeof metadata.reply_to !== 'string')) throw new Error('Invalid message result');
  if (payload.kind === 'key-update-ack') {
    return `${english ? 'Session-key renewal confirmed' : 'Sitzungsschlüsselerneuerung bestätigt'}\n\n${payload.text}\n\nID: ${payload.id}`;
  }
  return `${payload.text}\n\nID: ${payload.id}\n${english ? 'Sender time' : 'Absenderzeit'}: ${messageDateTime(metadata.created_at, english)}`
    + (metadata.reply_to ? `\n${english ? 'Reply to' : 'Antwort auf'}: ${metadata.reply_to}` : '');
}
