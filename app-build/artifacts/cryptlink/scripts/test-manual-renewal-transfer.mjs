// Real MLS packets and durable retry identifiers. Transport/radio and iPhone
// UI evidence remain separate; source assertions only check the UI wiring.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const source = await readFile(new URL('public/ratchet-wasm/qyveil_lab.js', root), 'utf8');
const wasm = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
await wasm.default({ module_or_path: await readFile(new URL('public/ratchet-wasm/qyveil_lab_bg.wasm', root)) });
const engines = [new wasm.BrowserLab(true), new wasm.BrowserLab(true)];
const req = (i, value) => JSON.parse(engines[i].request(JSON.stringify(value)));
try {
  const offer = req(0, { operation: 'Offer', production: true });
  const answer = req(1, { operation: 'Join', bundle: offer.bundle });
  const id = offer.id;
  const accepted = req(0, { operation: 'Answer', id, bundle: answer.bundle });
  for (let i = 0; i < 2; i++) req(i, { operation: 'Confirm', id, code: accepted.code });
  const peer = i => req(i, { operation: 'List' }).connections.find(p => p.id === id);
  const op = 'f'.repeat(32);
  const original = req(0, { operation: 'UpdateKeys', id, operation_id: op }).packet;
  // The manage screen uses native outbox IDs, not the packet hash or a link.
  assert.equal(peer(0).recovery_packet, op);
  function restart(i) {
    const snapshot = engines[i].snapshot();
    engines[i].free();
    engines[i] = wasm.BrowserLab.restore(snapshot, true);
  }
  restart(0);
  const packet = req(0, { operation: 'Resend', id, message: peer(0).recovery_packet }).packet;
  assert.equal(packet, original);
  // Durable transport success alone must not confirm the key exchange.
  req(0, { operation: 'TransportDelivery', id, message: op, state: 'stored' });
  assert.equal(peer(0).recovery_pending, true);
  const incoming = req(1, { operation: 'Import', packet });
  req(1, { operation: 'Read', id, receipt: incoming.receipt });
  const ackId = peer(1).recovery_ack;
  assert.match(ackId, /^[a-f0-9]{32}$/);
  const ack = req(1, { operation: 'Resend', id, message: ackId }).packet;
  restart(1);
  assert.equal(req(1, { operation: 'Resend', id, message: peer(1).recovery_ack }).packet, ack);
  const confirmation = req(0, { operation: 'Import', packet: ack });
  req(0, { operation: 'Read', id, receipt: confirmation.receipt });
  assert.equal(peer(0).recovery_pending, false);
  for (let i = 0; i < 2; i++) {
    const sent = req(i, { operation: 'Send', id, operation_id: String(i + 1).repeat(32),
      text: 'after manual renewal', created_at: 1, reply_to: null });
    const received = req(1 - i, { operation: 'Import', packet: sent.packet });
    const plain = req(1 - i, { operation: 'Read', id, receipt: received.receipt });
    assert.equal(plain.text, 'after manual renewal');
  }
  const ui = await readFile(new URL('components/RatchetScreen.tsx', root), 'utf8');
  assert.match(ui, /messageId=\{\(p\.recovery_packet \|\| p\.recovery_ack\)!\}/);
  assert.match(ui, /methods\.push && p\.confirmed/);
  console.log('PASS: manual renewal and confirmation outbox IDs survive restart, retry identical packets, transport receipt is not renewal confirmation, bidirectional MLS messages work afterward; Push UI wiring checked.');
} finally {
  for (const engine of engines) engine.free();
}
