import { getRandomBytes } from 'expo-crypto';
import { bytesToHex } from '@noble/hashes/utils.js';
import { sha384 } from '@noble/hashes/sha2.js';
import { labRequest } from '../ratchet-lab';
import { renewalActivity } from '../renewal-activity';
import { renewalCoordinator, type RenewalWire } from '../renewal-coordinator';
import { getRenewalState, reserveRenewal, cancelRenewal, completeRenewal, commitReservedRenewal } from '../renewal-reservation';
import { processRenewalControl } from '../renewal-control';

type Hooks = {
  busy(): boolean; send(value: RenewalWire): void;
  packet(packet: string): Promise<void>; fault(): void;
};
export type OnlineRenewal = (hooks: Hooks) => ReturnType<typeof renewalCoordinator>;
const foreground = renewalActivity.ready;
const receipt = (packet: string) => bytesToHex(sha384(new TextEncoder().encode(packet)));
export async function renewalNeedsConnection(id: string): Promise<boolean> {
  if (!foreground()) return false;
  try { return (await getRenewalState(id)).reservation !== null; } catch { return false; }
}
/** Only new, capable foreground cores opt in. Old peers keep their ordinary
 * transport, without new frame types or a fallback to generic message Read. */
export async function onlineRenewal(id: string, live: () => boolean,
  authorized: () => Promise<void>): Promise<OnlineRenewal | undefined> {
  if (!foreground()) return;
  try { await getRenewalState(id); } catch { return; }
  async function guard() {
    if (!foreground() || !live()) throw Error('Renewal requires an unlocked foreground app');
    await authorized();
    if (!foreground() || !live()) throw Error('Renewal interrupted');
  }
  return hooks => renewalCoordinator({
    live: () => foreground() && live(), busy: () => renewalActivity.busy() || hooks.busy(),
    now: Date.now, randomId: () => bytesToHex(getRandomBytes(16)),
    hold: op => renewalActivity.holdRenewal(id, op),
    state: async () => { await guard(); return getRenewalState(id); },
    reserve: async op => { await guard(); return reserveRenewal(id, op); },
    cancel: async op => { await guard(); return cancelRenewal(id, op); },
    complete: async op => { await guard(); return completeRenewal(id, op); },
    commit: async op => { await guard(); await commitReservedRenewal(id, op); },
    process: async (expected, op) => {
      await guard();
      // The foreground inbox bridge may already have imported it. If not,
      // import precisely the referenced ciphertext; never read any other row.
      const inbox = await import('./inbox');
      for (const row of await inbox.pendingCiphertext()) {
        if (row.connection !== id || receipt(row.packet) !== expected) continue;
        await guard();
        const result = await labRequest<{ receipt: string }>({ operation: 'Import', packet: row.packet }, true);
        if (result.receipt !== expected) throw Error('Renewal receipt mismatch');
      }
      await guard();
      await processRenewalControl(id, expected, op);
      const events = await import('./inbox-events'); events.notifyInboxImported();
    },
    resend: async (message, op) => {
      await guard();
      const { packet } = await labRequest<{ packet: string }>({ operation: 'Resend', id, message }, true);
      await guard(); await hooks.packet(packet); await guard();
      await labRequest({ operation: 'TransportDelivery', id, message, state: 'stored' }, true);
      await guard();
      hooks.send({ v: 1, kind: 'apply', operation: op, receipt: receipt(packet) });
    },
    send: hooks.send, fault: hooks.fault,
  });
}
