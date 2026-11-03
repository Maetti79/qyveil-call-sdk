import { defaultTransportOrigin } from '@/lib/transport/default-origin';
import { validReveal, type Role, type Reveal } from './verification';

export type Participant = { commitment: string | null; reveal: Reveal | null; attempts: number; confirmation: string | null; payload?: string | null };
export type Snapshot = {
  protocol: 'qyveil-rendezvous-prototype-1'; id: string; role: Role; remainingMs: number;
  closed: boolean; a: Participant; b: Participant | null; token?: string; code?: string;
  mode?: 'contacts-v1';
};
const hex = (v: unknown, n: number) => typeof v === 'string' && v.length === n && /^[a-f0-9]+$/.test(v);
function participant(v: unknown): v is Participant {
  const p = v as Participant | null;
  return !!p && (p.commitment === null || hex(p.commitment, 96))
    && (p.reveal === null || validReveal(p.reveal))
    && Number.isInteger(p.attempts) && p.attempts >= 0 && p.attempts <= 3
    && (p.confirmation === null || hex(p.confirmation, 96))
    && (p.payload === undefined || p.payload === null || (typeof p.payload === 'string'
      && p.payload.length >= 56 && p.payload.length <= 50000 && p.payload.length % 2 === 0 && /^[a-f0-9]+$/.test(p.payload)));
}
export function parseSnapshot(value: unknown): Snapshot {
  const s = value as Snapshot | null;
  if (!s || s.protocol !== 'qyveil-rendezvous-prototype-1' || !hex(s.id, 32)
    || !['a', 'b'].includes(s.role) || typeof s.closed !== 'boolean'
    || !Number.isFinite(s.remainingMs) || s.remainingMs < 0 || s.remainingMs > 300_000
    || !participant(s.a) || (s.b !== null && !participant(s.b))
    || (s.token !== undefined && !hex(s.token, 64))
    || (s.code !== undefined && !/^[0-9ABCDEFGHJKLMNPRTUVWXY]{12}$/.test(s.code))
    || (s.mode !== undefined && s.mode !== 'contacts-v1')) throw new Error('Invalid prototype response');
  return s;
}
export class PrototypeAPIError extends Error {
  constructor(readonly status: number) { super('Rendezvous prototype request failed'); }
}
export async function prototypeRequest(body: Record<string, unknown>, signal?: AbortSignal): Promise<Snapshot> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener('abort', abort);
  const timeout = setTimeout(abort, 8000);
  try {
    const response = await fetch(`${defaultTransportOrigin()}/api/rendezvous-prototype`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: controller.signal, credentials: 'omit', cache: 'no-store',
      redirect: 'error',
    });
    if (!response.ok) throw new PrototypeAPIError(response.status);
    const raw = await response.text();
    if (raw.length > 110000) throw new Error('Prototype response too large');
    return parseSnapshot(JSON.parse(raw));
  } finally {
    clearTimeout(timeout); signal?.removeEventListener('abort', abort);
  }
}
