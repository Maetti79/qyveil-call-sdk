import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

type Row = { connection: string; message: string; guard: string; phase: 'waiting' | 'released' | 'stored' | 'cancelled' };
type Module = {
  scheduledSenderVersion?(): number;
  scheduledAuthorize(enabled: boolean): Promise<void>;
  scheduledStage(connection: string, message: string, packet: string, at: number, token: string): Promise<void>;
  scheduledStatus(): Promise<Row[]>;
  scheduledCancel(connection: string, message: string): Promise<void>;
  scheduledForget(connection: string, message: string): Promise<void>;
};
function native() {
  if (Platform.OS !== 'ios') return null;
  const value = requireOptionalNativeModule<Module>('QyveilBackgroundTransport');
  return value?.scheduledSenderVersion?.() === 1 ? value : null;
}
export const backgroundScheduledAvailable = () => !!native();
export async function authorizeBackgroundScheduled(enabled: boolean) { await native()?.scheduledAuthorize(enabled); }
export async function stageBackgroundScheduled(connection: string, message: string, packet: string, at: number, token: string) {
  const module = native();
  if (!module) return false;
  // Only plain MLS packets are supported by the native sender. Image, file and
  // voice wrappers MUST remain intact for the foreground block sender. Never
  // extract and stage their inner packet without the encrypted attachment bytes.
  if (packet.length > 24576) return false;
  const outer = JSON.parse(packet);
  if (!outer || Object.keys(outer).sort().join(',') !== 'body,connection,domain,suite,version'
    || outer.connection !== connection || outer.domain !== 'qyveil-messages-mls3'
    || outer.version !== 3 || outer.suite !== 0x52 || typeof outer.body !== 'string'
    || !/^[A-Za-z0-9_-]+$/.test(outer.body)) return false;
  await module.scheduledStage(connection, message, packet, at, token);
  return true;
}
export async function backgroundScheduledStatus() {
  const rows = await native()?.scheduledStatus() ?? [];
  if (!Array.isArray(rows) || rows.length > 48 || rows.some(row =>
    !row || !/^[a-f0-9]{32}$/.test(row.connection) || !/^[a-f0-9]{32}$/.test(row.message)
    || !/^[a-f0-9]{64}$/.test(row.guard) || !['waiting', 'released', 'stored', 'cancelled'].includes(row.phase)))
    throw Error('Invalid background schedule status');
  return rows;
}
export async function cancelBackgroundScheduled(connection: string, message: string) { await native()?.scheduledCancel(connection, message); }
export async function forgetBackgroundScheduled(connection: string, message: string) { await native()?.scheduledForget(connection, message); }
