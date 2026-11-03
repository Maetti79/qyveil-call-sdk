import { labRequest } from './ratchet-lab';
import { getRenewalState } from './renewal-reservation';

export type RenewalControlResult =
  | { processed: false }
  | { processed: true; control: 'ack' }
  | { processed: true; control: 'commit'; ackId: string };

function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === keys.sort().join(',');
}

/**
 * Explicit control-only API. No scheduler, user-message Read, display action or
 * fallback to an older native core. Callers must separately coordinate both
 * peers, active calls and sends before attempting automatic renewal.
 */
export async function processRenewalControl(id: string, receipt: string, reservation?: string): Promise<RenewalControlResult> {
  if (!/^[a-f0-9]{32}$/.test(id) || !/^[a-f0-9]{96}$/.test(receipt)
      || (reservation !== undefined && !/^[a-f0-9]{32}$/.test(reservation))) {
    throw new Error('Invalid renewal control reference');
  }
  const status = await labRequest<unknown>({ operation: 'ControlStatus' }, true);
  if (!exact(status, ['control_processing_version']) || status.control_processing_version !== 1) {
    throw new Error('New iPhone build required for control-only processing');
  }
  if (reservation !== undefined) {
    const state = await getRenewalState(id);
    if (state.reservation?.operation_id !== reservation) throw new Error('Renewal reservation does not match');
  }
  const result = await labRequest<unknown>({
    operation: 'ProcessControl', id, receipt, ...(reservation !== undefined ? { reservation } : {}),
  }, true);
  if (exact(result, ['control_processing_version', 'processed'])
      && result.control_processing_version === 1 && result.processed === false) return { processed: false };
  if (exact(result, ['control_processing_version', 'processed', 'control'])
      && result.control_processing_version === 1 && result.processed === true && result.control === 'ack') {
    return { processed: true, control: 'ack' };
  }
  if (exact(result, ['control_processing_version', 'processed', 'control', 'ack_id'])
      && result.control_processing_version === 1 && result.processed === true && result.control === 'commit'
      && typeof result.ack_id === 'string' && /^[a-f0-9]{32}$/.test(result.ack_id)) {
    return { processed: true, control: 'commit', ackId: result.ack_id };
  }
  throw new Error('Unconfirmed control-only result');
}
