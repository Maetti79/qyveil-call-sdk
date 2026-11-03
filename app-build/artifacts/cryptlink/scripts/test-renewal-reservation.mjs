// Same Rust WASM + real JS APIs. No transport scheduler/device evidence.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
const root = new URL('../', import.meta.url);
const source = await readFile(new URL('public/ratchet-wasm/qyveil_lab.js', root), 'utf8');
const wasm = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
await wasm.default({ module_or_path: await readFile(new URL('public/ratchet-wasm/qyveil_lab_bg.wasm', root)) });
const bundle = await build({
  stdin: { contents: `export * from './lib/renewal-reservation'; export * from './lib/renewal-control';`,
    resolveDir: root.pathname, loader: 'ts' },
  bundle: true, write: false, format: 'esm', platform: 'node',
  plugins: [{ name: 'reservation-bridge', setup(builder) {
    builder.onResolve({ filter: /^\.\/ratchet-lab$/ }, () => ({ path: 'bridge', namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
      contents: 'export const labRequest = (...args) => globalThis.__reservationEngine(...args);',
    }));
  } }],
});
const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
let a = new wasm.BrowserLab(true), b = new wasm.BrowserLab(true);
const req = (peer, input) => JSON.parse(peer.request(JSON.stringify(input)));
const snapshotRejected = (peer, input) => {
  const before = peer.snapshot();
  assert.throws(() => req(peer, input));
  assert.equal(peer.snapshot(), before);
};
let current = a;
globalThis.__reservationEngine = async (input, production) => {
  assert.equal(production, true);
  return req(current, input);
};
try {
  const offer = req(a, { operation: 'Offer', production: true });
  const answer = req(b, { operation: 'Join', bundle: offer.bundle });
  const id = offer.id, op = 'a'.repeat(32);
  const accepted = req(a, { operation: 'Answer', id, bundle: answer.bundle });
  for (const p of [a, b]) req(p, { operation: 'Confirm', id, code: accepted.code });
  const initial = a.snapshot();
  assert.equal((await api.getRenewalState(id)).reservation, null);
  assert.equal(a.snapshot(), initial);
  const prepared = await api.reserveRenewal(id, op);
  assert.equal(prepared.reservation.phase, 'prepared');
  // Restore the exact persisted core state; this is not rollback to an old epoch.
  const saved = a.snapshot(); a.free(); a = wasm.BrowserLab.restore(saved, true);
  current = a;
  assert.deepEqual(await api.getRenewalState(id), prepared);
  snapshotRejected(a, { operation: 'Send', id, operation_id: 'b'.repeat(32), text: 'blocked', created_at: 1, reply_to: null });
  snapshotRejected(a, { operation: 'CallExport', id, context: 'c'.repeat(64) });
  snapshotRejected(a, { operation: 'UpdateKeys', id, operation_id: op });
  current = b;
  assert.equal((await api.reserveRenewal(id, op)).role, 'receiver');
  await assert.rejects(api.commitReservedRenewal(id, op), /initiator/);
  current = a;
  const commit = await api.commitReservedRenewal(id, op);
  assert.deepEqual(await api.commitReservedRenewal(id, op), commit);
  await assert.rejects(api.cancelRenewal(id, op));
  await assert.rejects(api.completeRenewal(id, op));
  const receipt = req(b, { operation: 'Import', packet: commit.packet }).receipt;
  req(a, { operation: 'TransportDelivery', id, message: op, state: 'stored' });
  current = b;
  await assert.rejects(api.processRenewalControl(id, receipt));
  await assert.rejects(api.processRenewalControl(id, receipt, 'd'.repeat(32)));
  const processed = await api.processRenewalControl(id, receipt, op);
  assert.equal(processed.control, 'commit');
  const ack = req(b, { operation: 'Resend', id, message: processed.ackId });
  current = a;
  const ackReceipt = req(a, { operation: 'Import', packet: ack.packet }).receipt;
  assert.equal((await api.processRenewalControl(id, ackReceipt, op)).control, 'ack');
  const completed = await api.completeRenewal(id, op);
  assert.equal(completed.last.outcome, 'completed');
  assert.deepEqual(await api.completeRenewal(id, op), completed);
  current = b;
  await assert.rejects(api.completeRenewal(id, op)); // Not delivered yet.
  req(b, { operation: 'TransportDelivery', id, message: processed.ackId, state: 'stored' });
  await api.completeRenewal(id, op);
  current = a;
  const cancelledId = 'e'.repeat(32);
  await api.reserveRenewal(id, cancelledId);
  await api.cancelRenewal(id, cancelledId);
  assert.equal((await api.cancelRenewal(id, cancelledId)).last.outcome, 'cancelled');
  await assert.rejects(api.reserveRenewal(id, cancelledId));
  const valid = await api.getRenewalState(id);
  for (const malformed of [
    null, {}, { ...valid, text: 'unexpected plaintext' }, { ...valid, renewal_reservation_version: 0 },
    { ...valid, epoch: Number.MAX_SAFE_INTEGER + 1 },
    { ...valid, reservation: { operation_id: op, epoch: 0, phase: ['prepared'], ack_id: null } },
    { ...valid, last: { operation_id: op, outcome: 'unknown' } },
  ]) {
    let calls = 0;
    globalThis.__reservationEngine = async () => { calls++; return malformed; };
    await assert.rejects(api.reserveRenewal(id, op));
    assert.equal(calls, 1, 'bad capability/state must not attempt mutation');
  }
  let calls = [];
  globalThis.__reservationEngine = async input => {
    calls.push(input.operation);
    return valid; // Valid metadata but no requested reservation/terminal result.
  };
  await assert.rejects(api.reserveRenewal(id, op), /not confirmed/);
  await assert.rejects(api.cancelRenewal(id, op), /not confirmed/);
  await assert.rejects(api.completeRenewal(id, op), /not confirmed/);
  assert.ok(!calls.includes('Read'));
  calls = [];
  globalThis.__reservationEngine = async input => { calls.push(input.operation); throw Error('old native core'); };
  await assert.rejects(api.reserveRenewal(id, op), /old native core/);
  assert.deepEqual(calls, ['RenewalStatus']);
  calls = [];
  await assert.rejects(api.reserveRenewal('invalid', op));
  assert.equal(calls.length, 0);
} finally {
  a.free(); b.free(); delete globalThis.__reservationEngine;
}
console.log('PASS: real-WASM reserved renewal and JS APIs, persisted exclusion, fixed roles, exact retry, durable ack, terminal retries, strict responses and no old-core fallback. Scheduling is tested separately.');
