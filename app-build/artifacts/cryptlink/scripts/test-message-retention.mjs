// Actual shared PQ MLS WASM core, not mocked cryptography.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const root = new URL('../', import.meta.url);
const source = await readFile(new URL('public/ratchet-wasm/qyveil_lab.js', root), 'utf8');
const wasm = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
await wasm.default({ module_or_path: await readFile(new URL('public/ratchet-wasm/qyveil_lab_bg.wasm', root)) });
let A = new wasm.BrowserLab(true), B = new wasm.BrowserLab(true);
const C = new wasm.BrowserLab(true);
const core = (engine, request) => {
  try { return JSON.parse(engine.request(JSON.stringify(request))); }
  catch (cause) { throw new Error(`Retention test: ${request.operation} ${request.operation_id ?? request.receipt ?? ''}`, { cause }); }
};
function pair(left, right) {
  const offer = core(left, { operation: 'Offer', production: true });
  const answer = core(right, { operation: 'Join', bundle: offer.bundle });
  const ready = core(left, { operation: 'Answer', id: offer.id, bundle: answer.bundle });
  core(left, { operation: 'Confirm', id: offer.id, code: ready.code });
  core(right, { operation: 'Confirm', id: offer.id, code: answer.code });
  return offer.id;
}
const peer = (engine, id) => core(engine, { operation: 'List' }).connections.find(p => p.id === id);
const count = p => new Set([...p.pending, ...p.archives]).size;
const idFor = n => n.toString(16).padStart(32, '0');
const base = 1792922400000;
try {
  const id = pair(A, B), other = pair(A, C);
  const otherPacket = core(A, { operation: 'Send', id: other, operation_id: idFor(900), text: 'Other contact', created_at: base });
  core(C, { operation: 'Import', packet: otherPacket.packet, received_at: base });
  const records = [];
  for (let n = 1; n <= 106; n++) {
    const fromA = n % 2 === 1, sender = fromA ? A : B, recipient = fromA ? B : A;
    const request = { operation: 'Send', id, operation_id: idFor(n), text: `Message ${n}`,
      created_at: base + n, ...(n % 7 === 0 ? { one_time: true, password: 'protected-test' } : {}) };
    const sent = core(sender, request);
    const received = core(recipient, { operation: 'Import', packet: sent.packet, received_at: base + n });
    records.push({ request, sent, received, fromA });
    assert.ok(count(peer(A, id)) <= 100);
    assert.ok(count(peer(B, id)) <= 100);
  }
  let current = peer(A, id);
  assert.equal(count(current), 100);
  assert.equal(current.history_limit, 100);
  assert.equal(count(peer(A, other)), 1, 'retention is per contact, not global');
  assert.equal(current.can_send, true);
  for (const record of records.slice(0, 6)) {
    assert.ok(!current.archives.includes(record.request.operation_id));
    assert.ok(!current.pending.includes(record.received.receipt));
  }
  assert.ok(current.removed_messages.includes(records[0].request.operation_id));
  assert.ok(current.removed_messages.includes(records[1].received.receipt.slice(0, 32)));
  const duplicate = core(A, { operation: 'Import', packet: records[1].sent.packet, received_at: base + 999 });
  assert.equal(duplicate.duplicate, true, 'evicted unread packet cannot reappear');
  assert.equal(count(peer(A, id)), 100);
  const before = JSON.stringify(peer(A, id));
  assert.throws(() => core(A, { ...records.at(-2).request, text: 'different retry content' }));
  assert.equal(JSON.stringify(peer(A, id)), before, 'failed sends commit no deletion');
  assert.equal(core(B, { operation: 'Import', packet: records.at(-2).sent.packet }).duplicate, true);
  assert.equal(count(peer(B, id)), 100, 'duplicates do not evict another message');
  const tampered = JSON.parse(records.at(-1).sent.packet);
  const body = Buffer.from(tampered.body, 'base64url'); body[body.length - 1] ^= 1;
  tampered.body = body.toString('base64url');
  const legitimate = peer(A, id);
  try {
    const untrusted = core(A, { operation: 'Import', packet: JSON.stringify(tampered), received_at: base + 9999 });
    const after = peer(A, id);
    assert.deepEqual(after.archives, legitimate.archives, 'unauthenticated data never evicts an archive');
    assert.ok(legitimate.pending.every(receipt => after.pending.includes(receipt)), 'unauthenticated data never evicts a valid unread message');
    core(A, { operation: 'DeleteMessage', id, message: untrusted.receipt });
  } catch (error) {
    if (error.cause !== 'Test operation rejected; state unchanged') throw error;
  }

  // Newest then oldest retained incoming message, both out of order.
  for (const engine of [A, B]) {
    const saved = peer(engine, id);
    for (const receipt of [saved.pending[0], saved.archives[0]]) {
      const protection = core(engine, { operation: 'Inspect', id, receipt });
      assert.deepEqual(Object.keys(protection).sort(),
        ['one_time', 'password_protected', 'protection_version', 'tap_required'],
        'retention bookkeeping must never extend the strict reader protection contract');
    }
  }
  for (const n of [106, 8]) {
    const row = records[n - 1];
    assert.equal(core(A, { operation: 'Read', id, receipt: row.received.receipt }).text, `Message ${n}`);
    assert.equal(count(peer(A, id)), 100, 'reading changes IDs but not the message count');
  }
  const snapshot = A.snapshot(); A.free(); A = wasm.BrowserLab.restore(snapshot, true);
  const next = core(A, { operation: 'Send', id, operation_id: idFor(107), text: 'After restart', created_at: base + 107 });
  assert.equal(count(peer(A, id)), 100);
  assert.ok(!peer(A, id).archives.includes(idFor(7)), 'read/remap and restart preserve oldest-first ordering');
  assert.ok(next.pruned_messages.messages.includes(idFor(7)));
  assert.throws(() => core(A, { operation: 'Resend', id, message: idFor(1) }));
  assert.throws(() => core(A, { operation: 'Read', id, receipt: records[1].received.receipt }));
  core(B, { operation: 'Import', packet: next.packet, received_at: base + 107 });

  // Finish all retained unread messages before a normal session renewal.
  for (const engine of [A, B]) for (const receipt of peer(engine, id).pending) {
    const result = core(engine, { operation: 'Read', id, receipt });
    if (result.password_required) core(engine, { operation: 'Read', id, receipt, password: 'protected-test' });
  }
  const renewal = core(A, { operation: 'UpdateKeys', id, operation_id: idFor(108) });
  const renewReceipt = core(B, { operation: 'Import', packet: renewal.packet, received_at: base + 108 });
  core(B, { operation: 'Read', id, receipt: renewReceipt.receipt });
  const ack = peer(B, id).recovery_ack;
  const confirmation = core(B, { operation: 'Resend', id, message: ack });
  const ackReceipt = core(A, { operation: 'Import', packet: confirmation.packet, received_at: base + 109 });
  core(A, { operation: 'Read', id, receipt: ackReceipt.receipt });
  const resumed = core(A, { operation: 'Send', id, operation_id: idFor(110), text: 'Renewed channel still works', created_at: base + 110 });
  const resumedReceipt = core(B, { operation: 'Import', packet: resumed.packet, received_at: base + 110 });
  assert.equal(core(B, { operation: 'Read', id, receipt: resumedReceipt.receipt }).text, 'Renewed channel still works');
  assert.equal(core(A, { operation: 'Resend', id, message: idFor(108) }).packet, renewal.packet,
    'retention does not discard protocol renewal state');
  assert.equal(count(peer(A, other)), 1);
  console.log('PASS: actual PQ MLS mixed/unread/protected 100-message rolling history, per-contact scope, oldest order, duplicates, failure rollback, receipt remapping, restart, replay markers and key renewal.');
} finally { A.free(); B.free(); C.free(); }
