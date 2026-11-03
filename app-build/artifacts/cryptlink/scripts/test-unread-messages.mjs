import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isUnreadMessage, unreadMessageCount, unreadDescription } from '../lib/unread-messages.ts';

const mixed = { pending: ['new', 'new', 'own'], outbox: ['own'] };
assert.equal(unreadMessageCount(mixed), 1, 'Count unique incoming receipts only');
assert.equal(isUnreadMessage(mixed, 'new'), true);
assert.equal(isUnreadMessage(mixed, 'new', true), false, 'Visible messages have no unread marker');
assert.equal(isUnreadMessage(mixed, 'own'), false);
assert.equal(isUnreadMessage(mixed, 'archived'), false);
assert.equal(unreadMessageCount({ pending: [], outbox: [] }), 0);
assert.equal(unreadMessageCount({ pending: Array.from({ length: 100 }, (_, i) => `${i}`), outbox: [] }), 100);
assert.equal(unreadDescription(1, true), '1 unread message');
assert.equal(unreadDescription(2, true), '2 unread messages');
assert.equal(unreadDescription(1, false), '1 ungelesene Nachricht');
assert.equal(unreadDescription(2, false), '2 ungelesene Nachrichten');

// Actual PQ engine: listing, inspecting and a password prompt do not mark Read.
const root = new URL('../', import.meta.url);
const generated = await readFile(new URL('public/ratchet-wasm/qyveil_lab.js', root), 'utf8');
const wasm = await import(`data:text/javascript;base64,${Buffer.from(generated).toString('base64')}`);
await wasm.default({ module_or_path: await readFile(new URL('public/ratchet-wasm/qyveil_lab_bg.wasm', root)) });
const a = new wasm.BrowserLab(true), b = new wasm.BrowserLab(true);
const request = (engine, value) => JSON.parse(engine.request(JSON.stringify(value)));
try {
  const offer = request(a, { operation: 'Offer', production: true });
  const answer = request(b, { operation: 'Join', bundle: offer.bundle });
  const accepted = request(a, { operation: 'Answer', id: offer.id, bundle: answer.bundle });
  for (const engine of [a, b]) request(engine, { operation: 'Confirm', id: offer.id, code: accepted.code });
  const peer = engine => request(engine, { operation: 'List' }).connections.find(p => p.id === offer.id);
  assert.equal(unreadMessageCount(peer(b)), 0);
  const send = (n, extra = {}) => {
    const { packet } = request(a, { operation: 'Send', id: offer.id, operation_id: n.toString(16).padStart(32, '0'),
      text: 'Unread fixture', created_at: Date.now(), reply_to: null, ...extra });
    return { ...request(b, { operation: 'Import', packet }), packet };
  };
  const first = send(1);
  const protectedMessage = send(2, { one_time: true, password: 'private words 123' });
  assert.equal(unreadMessageCount(peer(a)), 0, 'Own outgoing archives are not unread');
  assert.equal(unreadMessageCount(peer(b)), 2);
  request(b, { operation: 'Inspect', id: offer.id, receipt: protectedMessage.receipt });
  assert.equal(unreadMessageCount(peer(b)), 2, 'Inspect/list leave messages unread');
  request(b, { operation: 'Read', id: offer.id, receipt: first.receipt });
  assert.equal(unreadMessageCount(peer(b)), 1);
  assert.equal(isUnreadMessage(peer(b), first.receipt), false, 'Archived incoming message stays read');
  assert.deepEqual(request(b, { operation: 'Read', id: offer.id, receipt: protectedMessage.receipt }), { password_required: true });
  assert.throws(() => request(b, { operation: 'Read', id: offer.id, receipt: protectedMessage.receipt, password: 'incorrect password' }));
  assert.equal(unreadMessageCount(peer(b)), 1, 'Password cancellation/failure does not clear unread');
  const restored = wasm.BrowserLab.restore(b.snapshot(), true);
  try { assert.equal(unreadMessageCount(peer(restored)), 1, 'Unread count survives engine restart'); }
  finally { restored.free(); }
  request(b, { operation: 'Read', id: offer.id, receipt: protectedMessage.receipt, password: 'private words 123' });
  assert.equal(unreadMessageCount(peer(b)), 0, 'Successful protected read clears its unread count');
  assert.throws(() => request(b, { operation: 'Import', packet: protectedMessage.packet }), 'Consumed one-time message cannot become unread again');
} finally {
  a.free(); b.free();
}
console.log('PASS: unread counts/markers, own/read exclusion, localization, 100-message counts, real PQ read/password/one-time semantics and restart persistence.');
