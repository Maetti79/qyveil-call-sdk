import type { Packet } from './protocol';

// Deliberately no plaintext field. Only sealed records and transport ciphertext may enter React state.
export interface LocalMessage {
  id: string;
  connection: string;
  createdAt: number;
  direction: 'incoming' | 'outgoing';
  status: 'pending' | 'received' | 'prepared' | 'shared';
  record?: string;
  packet?: Packet;
  link?: string;
  packetDigest?: string;
  sourceMessageID?: string;
}
export function validateProtectedRecord(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length > 100000) throw new Error('Ungültiger geschützter Datensatz.');
  const r = JSON.parse(raw);
  if (r?.v === 3) {
    if (Object.keys(r).sort().join(',') !== 'cipher,id,v' || typeof r.id !== 'string' ||
      !/^[A-Za-z0-9_.-]{1,120}$/.test(r.id) || typeof r.cipher !== 'string' || !r.cipher.length) {
      throw new Error('Ungültiger lokaler Datensatz.');
    }
    return raw;
  }
  const fields = r?.platform === 'ios' ? ['v', 'platform', 'id', 'cipher'] : ['v', 'platform', 'id', 'cipher', 'nonce', 'wrappedKey'];
  if (r?.v !== 1 || !['ios', 'android'].includes(r.platform) ||
    Object.keys(r).sort().join(',') !== fields.sort().join(',') ||
    !/^[A-Za-z0-9_.-]{1,120}$/.test(r.id) || typeof r.cipher !== 'string' || !r.cipher.length ||
    (r.platform === 'android' && (typeof r.nonce !== 'string' || typeof r.wrappedKey !== 'string'))) {
    throw new Error('Ungültiger geschützter Datensatz.');
  }
  return raw;
}
export function validateHistory(value: unknown): LocalMessage {
  if (!value || typeof value !== 'object') throw new Error('Ungültiger Verlauf.');
  const m = value as LocalMessage;
  const allowed = ['id', 'connection', 'createdAt', 'direction', 'status', 'record', 'packet', 'link', 'packetDigest', 'sourceMessageID'];
  if (Object.keys(m).some(key => !allowed.includes(key)) ||
    !/^[A-Za-z0-9_-]{22}$/.test(m.id) || !/^[A-Za-z0-9_-]{22}$/.test(m.connection) ||
    !Number.isSafeInteger(m.createdAt) || !['incoming', 'outgoing'].includes(m.direction) ||
    !['pending', 'received', 'prepared', 'shared'].includes(m.status)) throw new Error('Ungültiger Verlauf: kein Klartext erlaubt.');
  if (m.status === 'pending' || m.packet) {
    if (m.direction !== 'incoming' || !['pending', 'received'].includes(m.status) || !m.packet || m.record ||
      Object.keys(m.packet).sort().join(',') !== 'cipher,connection,nonce,recipient,sender,v' ||
      m.packet.v !== 1 || m.packet.connection !== m.connection ||
      ['sender', 'recipient', 'nonce', 'cipher'].some(key => typeof m.packet![key as keyof Packet] !== 'string') ||
      (m.status === 'received' && !m.sourceMessageID)) throw new Error('Ungültiges verschlüsseltes Eingangspaket.');
  } else {
    validateProtectedRecord(m.record);
    if (m.packet) throw new Error('Transportpaket wurde nach lokalem Schutz nicht entfernt.');
  }
  if (m.link !== undefined && typeof m.link !== 'string') throw new Error('Ungültiger Nachrichtenlink.');
  if (m.packetDigest !== undefined && !/^[a-f0-9]{64}$/.test(m.packetDigest)) throw new Error('Ungültiger Verlauf.');
  if (m.sourceMessageID !== undefined && !/^[A-Za-z0-9_-]{22}$/.test(m.sourceMessageID)) throw new Error('Ungültiger Verlauf.');
  return m;
}