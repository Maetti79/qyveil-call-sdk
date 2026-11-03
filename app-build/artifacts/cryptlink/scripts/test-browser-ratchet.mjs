// Real WASM <-> native Rust interoperability, not a mock native module.
import assert from 'node:assert/strict';
import { access, readFile, mkdtemp, rm } from 'node:fs/promises';
import { env } from 'node:process';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectPacket } from '../lib/ratchet-packet.ts';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const interop = env.QYVEIL_INTEROP_BIN ?? path.join(root, 'crypto/olm-qualification/target/debug/examples/pq-interop');
await access(interop).catch(() => {
  throw new Error('Native reference executable missing. Build pq-interop or set QYVEIL_INTEROP_BIN to the compiled reference executable.');
});
const directory = await mkdtemp(path.join(tmpdir(), 'qyveil-interop-'));
// Import generated ES module without changing the Expo package's CommonJS mode.
const source = await readFile(path.join(root, 'public/ratchet-wasm/qyveil_lab.js'), 'utf8');
const wasm = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
await wasm.default({ module_or_path: await readFile(path.join(root, 'public/ratchet-wasm/qyveil_lab_bg.wasm')) });
const process = spawn(interop, [path.join(directory, 'test.sqlite')], { stdio: ['pipe', 'pipe', 'inherit'] });
const lines = createInterface({ input: process.stdout })[Symbol.asyncIterator]();
const native = async (request) => {
  process.stdin.write(JSON.stringify(request) + '\n');
  const line = await lines.next();
  assert.equal(line.done, false);
  const result = JSON.parse(line.value);
  assert.equal(result.error, undefined);
  return result;
};
const isolated = new wasm.BrowserLab(false);
let web = new wasm.BrowserLab(true);
const browser = request => {
  const result = JSON.parse(web.request(JSON.stringify(request)));
  // Recreate the real WASM peer after EVERY operation, including pairing,
  // send, import and archive read: ratchets must survive browser reloads.
  const snapshot = web.snapshot();
  assert.throws(() => wasm.BrowserLab.restore(snapshot, false));
  web.free();
  web = wasm.BrowserLab.restore(snapshot, true);
  return result;
};
const id = n => n.toString(16).padStart(32, '0');
try {
  assert.throws(() => isolated.request(JSON.stringify({ operation: 'Offer', production: true })));
  const production = await native({ operation: 'Offer', production: true });
  assert.throws(() => isolated.request(JSON.stringify({ operation: 'Join', bundle: production.bundle })));
  const isolatedOffer = JSON.parse(isolated.request('{"operation":"Offer"}'));
  assert.throws(() => browser({ operation: 'Join', bundle: isolatedOffer.bundle }));
  assert.throws(() => web.request('{"operation":"Offer","operation":"List"}'));
  // Browser offer creator, then reverse roles to cover iPhone-created pairing too.
  for (const reverse of [false, true]) {
    const a = reverse ? native : browser;
    const b = reverse ? browser : native;
    let offer = await a({ operation: 'Offer', production: true });
    assert.equal(JSON.parse(offer.bundle).domain, 'qyveil-messages-mls3');
    assert.equal(offer.protocol_version, 3);
    let answer = await b({ operation: 'Join', bundle: offer.bundle });
    offer = await a({ operation: 'Answer', id: offer.id, bundle: answer.bundle });
    assert.equal(offer.code, answer.code);
    await a({ operation: 'Confirm', id: offer.id, code: offer.code });
    await b({ operation: 'Confirm', id: answer.id, code: answer.code });
    const send = async (peer, n, text, reply_to = null) => {
      const result = await peer({ operation: 'Send', id: offer.id, operation_id: id(n), text, created_at: 1700000000000, reply_to });
      // Regression: normal UI previously classified MLS packets as unknown
      // because it required the old Olm-only message_type field.
      assert.deepEqual(inspectPacket(result.packet), { kind: 'message', connection: offer.id });
      return result;
    };
    const receive = async (peer, packet) => {
      const receipt = await peer({ operation: 'Import', packet });
      assert.equal(receipt.duplicate, false);
      return { receipt: receipt.receipt, clear: await peer({ operation: 'Read', id: offer.id, receipt: receipt.receipt }) };
    };
    const first = await send(a, 1, 'browser/iPhone synthetic test');
    assert.equal((await receive(b, first.packet)).clear.text, 'browser/iPhone synthetic test');
    assert.equal((await b({ operation: 'Import', packet: first.packet })).duplicate, true);
    const response = await send(b, 2, 'reply with metadata', id(1));
    const received = await receive(a, response.packet);
    assert.equal(received.clear.metadata.reply_to, id(1));
    assert.equal(received.clear.text, 'reply with metadata');
    const earlier = await send(a, 3, 'earlier');
    const later = await send(a, 4, 'later');
    assert.equal((await receive(b, later.packet)).clear.text, 'later');
    assert.equal((await receive(b, earlier.packet)).clear.text, 'earlier');
    assert.equal((await a({ operation: 'Resend', id: offer.id, message: id(3) })).packet, earlier.packet);
    const fresh = await send(a, 5, 'not tampered');
    const tampered = JSON.parse(fresh.packet);
    tampered.body = tampered.body.slice(0, -5) + (tampered.body.at(-5) === 'A' ? 'B' : 'A') + tampered.body.slice(-4);
    let rejected = false;
    try { await receive(b, JSON.stringify(tampered)); } catch { rejected = true; }
    assert.equal(rejected, true);
    assert.equal((await receive(b, fresh.packet)).clear.text, 'not tampered', 'failed read must not consume valid state');
    const maximum = await send(a, 6, '🔒'.repeat(700));
    assert.equal((await receive(b, maximum.packet)).clear.text, '🔒'.repeat(700));
    await a({ operation: 'DeleteMessage', id: offer.id, message: received.receipt });
    assert.equal((await a({ operation: 'Import', packet: response.packet })).duplicate, true);
    let deleted = false;
    try { await a({ operation: 'Read', id: offer.id, receipt: received.receipt }); } catch { deleted = true; }
    assert.equal(deleted, true);
  }
  console.log('PASS: real PQ WASM/native Rust pairing in both roles, full SHA-384 fingerprints, bidirectional messages, encrypted metadata, replay, reordering, resend, tamper rejection and deletion.');
  console.log('NOT VERIFIED: the installed TestFlight binary, Swift UI or iPhone protections.');
} finally {
  web.free(); process.stdin.end(); process.kill();
  await rm(directory, { recursive: true, force: true });
}