export type Inspected = { kind: 'offer' | 'answer' | 'message' | 'unknown' | 'broken'; connection?: string };
/** UI routing only. Never replaces the engine's schema/signature validation. */
export function inspectPacket(raw: string): Inspected {
  try {
    const v = JSON.parse(raw) as Record<string, unknown> | null;
    if (!v || typeof v !== 'object') return { kind: 'unknown' };
    const connection = typeof v.connection === 'string' ? v.connection : undefined;
    if (v.role === 'offer' || v.role === 'answer') return { kind: v.role, connection };
    if (v.domain === 'qyveil-messages-mls3' && v.version === 3
      && v.suite === 0x0052 && typeof v.body === 'string') return { kind: 'message', connection };
    // The separate isolated Olm lab still has this envelope shape.
    if ('message_type' in v && 'body' in v) return { kind: 'message', connection };
    return { kind: 'unknown', connection };
  } catch { return { kind: 'broken' }; }
}
