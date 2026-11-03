import type { ScheduledDelivery, TransportState } from './model';

// This metadata is saved with existing encrypted/device-protected transport
// state. Message bodies, passwords and encryption keys NEVER belong here.
export const scheduleKey = (connection: string, message: string) => `${connection}:${message}`;
export const MAX_SCHEDULES = 48;
export function validScheduleTime(value: number) {
  return Number.isSafeInteger(value) && value > 0 && value <= 4_102_444_800_000;
}
export function schedules(state: TransportState): Record<string, ScheduledDelivery> {
  const rows = state.schedules ?? {};
  if (!rows || typeof rows !== 'object' || Array.isArray(rows) || Object.keys(rows).length > MAX_SCHEDULES)
    throw Error('INVALID_SCHEDULE_STATE');
  for (const [key, row] of Object.entries(rows)) {
    if (!row || typeof row !== 'object' || typeof row.connection !== 'string' ||
      typeof row.message !== 'string' || !/^[a-f0-9]{32}$/.test(row.message) ||
      typeof row.guard !== 'string' || !row.guard || !validScheduleTime(row.notBefore) ||
      !['waiting', 'released', 'cancelled'].includes(row.phase) ||
      key !== scheduleKey(row.connection, row.message)) throw Error('INVALID_SCHEDULE_STATE');
  }
  return rows;
}
export function scheduledMessage(state: TransportState, connection: string, message: string) {
  return schedules(state)[scheduleKey(connection, message)];
}
export function scheduledMayDispatch(row: ScheduledDelivery | undefined, now: number, guard: string) {
  return !row || (row.phase === 'released' && row.guard === guard && validScheduleTime(now) && now >= row.notBefore);
}
export function reserveSchedule(state: TransportState, connection: string, message: string, notBefore: number, now: number) {
  const rows = schedules(state), key = scheduleKey(connection, message), previous = rows[key];
  const contact = state.contacts[connection];
  if (!contact?.enabled || !contact.automatic || !/^[a-f0-9]{32}$/.test(message) ||
    !validScheduleTime(notBefore) || !validScheduleTime(now)) throw Error('SCHEDULE_UNAVAILABLE');
  if (previous) {
    if (previous.phase !== 'waiting' || previous.notBefore !== notBefore || previous.guard !== contact.guard)
      throw Error('SCHEDULE_CONFLICT');
    return previous;
  }
  if (notBefore <= now || Object.keys(rows).length >= MAX_SCHEDULES) throw Error('INVALID_SCHEDULE_TIME_OR_LIMIT');
  const row: ScheduledDelivery = { connection, message, notBefore, guard: contact.guard, phase: 'waiting' };
  state.schedules = { ...rows, [key]: row };
  return row;
}
export function releaseSchedule(state: TransportState, connection: string, message: string, now: number) {
  const row = scheduledMessage(state, connection, message);
  if (!row) return;
  const contact = state.contacts[connection];
  if (!contact?.enabled || !contact.automatic || row.guard !== contact.guard ||
    row.phase === 'cancelled' || !validScheduleTime(now) || now < row.notBefore) throw Error('SCHEDULE_NOT_DUE');
  row.phase = 'released';
}
export function cancelSchedule(state: TransportState, connection: string, message: string) {
  const row = scheduledMessage(state, connection, message);
  if (!row || row.phase === 'released') throw Error('SCHEDULE_ALREADY_DISPATCHED');
  // Persist this tombstone BEFORE deleting ciphertext; a failed delete cannot
  // make a cancelled message eligible for transmission after restart.
  row.phase = 'cancelled';
}
