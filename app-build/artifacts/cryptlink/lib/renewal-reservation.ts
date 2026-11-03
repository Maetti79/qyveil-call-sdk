import { labRequest } from './ratchet-lab';

export type RenewalState = {
  renewal_reservation_version: 2;
  traffic: null | { sent: number; received: number };
  epoch: number;
  role: 'initiator' | 'receiver';
  reservation: null | {
    operation_id: string; epoch: number;
    phase: 'prepared' | 'committed' | 'confirmed'; ack_id: string | null;
  };
  last: null | { operation_id: string; outcome: 'cancelled' | 'completed' };
};

const validId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{32}$/.test(v);
const epoch = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
function exact(v: unknown, keys: string[]): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
    && Object.keys(v).sort().join(',') === [...keys].sort().join(',');
}
export function parseRenewalState(v: unknown): RenewalState {
  if (!exact(v, ['renewal_reservation_version', 'traffic', 'epoch', 'role', 'reservation', 'last'])
      || v.renewal_reservation_version !== 2 || !epoch(v.epoch)
      || (v.role !== 'initiator' && v.role !== 'receiver')) {
    throw new Error('Unconfirmed renewal reservation capability');
  }
  const r = v.reservation, last = v.last;
  if (v.traffic !== null && (!exact(v.traffic, ['sent', 'received'])
      || !epoch(v.traffic.sent) || !epoch(v.traffic.received))) throw new Error('Invalid renewal traffic counters');
  if (r !== null && (!exact(r, ['operation_id', 'epoch', 'phase', 'ack_id'])
      || !validId(r.operation_id) || !epoch(r.epoch)
      || (r.phase !== 'prepared' && r.phase !== 'committed' && r.phase !== 'confirmed')
      || (r.ack_id !== null && !validId(r.ack_id)))) {
    throw new Error('Invalid renewal reservation state');
  }
  if (last !== null && (!exact(last, ['operation_id', 'outcome']) || !validId(last.operation_id)
      || (last.outcome !== 'cancelled' && last.outcome !== 'completed'))) {
    throw new Error('Invalid renewal completion state');
  }
  return v as RenewalState;
}
function reference(id: string, operationId?: string) {
  if (!validId(id) || (operationId !== undefined && !validId(operationId))) {
    throw new Error('Invalid renewal reservation reference');
  }
}

/** Local native/WASM exclusion only. Does not prove remote or call readiness.
 * No timer, peer protocol, normal Read fallback or automatic recovery reset.
 */
export async function getRenewalState(id: string): Promise<RenewalState> {
  reference(id);
  return parseRenewalState(await labRequest<unknown>({ operation: 'RenewalStatus', id }, true));
}
async function change(operation: 'ReserveRenewal' | 'CancelRenewal' | 'CompleteRenewal',
  id: string, operationId: string): Promise<RenewalState> {
  reference(id, operationId);
  await getRenewalState(id); // Old cores must reject, not fall back to manual renewal.
  const result = parseRenewalState(await labRequest<unknown>({ operation, id, operation_id: operationId }, true));
  if (operation === 'ReserveRenewal') {
    if (result.reservation?.operation_id !== operationId) throw new Error('Reservation was not confirmed');
  } else if (result.reservation?.operation_id === operationId || result.last?.operation_id !== operationId
      || result.last.outcome !== (operation === 'CancelRenewal' ? 'cancelled' : 'completed')) {
    throw new Error('Reservation completion was not confirmed');
  }
  return result;
}
export const reserveRenewal = (id: string, operationId: string) => change('ReserveRenewal', id, operationId);
export const cancelRenewal = (id: string, operationId: string) => change('CancelRenewal', id, operationId);
export const completeRenewal = (id: string, operationId: string) => change('CompleteRenewal', id, operationId);

export async function commitReservedRenewal(id: string, operationId: string): Promise<{ packet: string }> {
  reference(id, operationId);
  const state = await getRenewalState(id);
  if (state.role !== 'initiator' || state.reservation?.operation_id !== operationId
      || !['prepared', 'committed'].includes(state.reservation.phase)) {
    throw new Error('Renewal is not reserved for this initiator');
  }
  // The core rechecks the token and pending traffic in the SAME transaction.
  const result = await labRequest<unknown>({
    operation: 'UpdateKeys', id, operation_id: operationId, reservation: operationId,
  }, true);
  if (!exact(result, ['packet']) || typeof result.packet !== 'string'
      || !result.packet.length || result.packet.length > 22528) throw new Error('Unconfirmed renewal packet');
  return { packet: result.packet };
}
