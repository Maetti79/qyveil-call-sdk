// Actual WASM <-> native SQLite core, both directions, no mock cryptography.
import assert from 'node:assert/strict';
import { access, readFile, mkdtemp, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const interop = process.env.QYVEIL_INTEROP_BIN ?? path.join(root, 'crypto/olm-qualification/target/debug/examples/pq-interop');
await access(interop).catch(() => {
  throw new Error('Native reference executable missing. Build pq-interop or set QYVEIL_INTEROP_BIN to the compiled reference executable.');
});
const source = await readFile(path.join(root, 'public/ratchet-wasm/qyveil_lab.js'), 'utf8');
const wasm = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
await wasm.default({ module_or_path: await readFile(path.join(root, 'public/ratchet-wasm/qyveil_lab_bg.wasm')) });
const directory = await mkdtemp(path.join(tmpdir(), 'qyveil-inspection-'));
let child, lines, web = new wasm.BrowserLab(true);
function start() {
  child = spawn(interop,
    [path.join(directory, 'fixture.sqlite')], { stdio: ['pipe', 'pipe', 'inherit'] });
  lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
}
async function stop() {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise(resolve => child.once('exit', resolve));
  child.stdin.end(); await exited;
}
async function native(request) {
  child.stdin.write(JSON.stringify(request) + '\n');
  const line = await lines.next();
  assert.equal(line.done, false);
  const result = JSON.parse(line.value);
  if (result.error) throw new Error(result.error);
  return result;
}
const browser = async request => JSON.parse(web.request(JSON.stringify(request)));
function restore() {
  const snapshot = web.snapshot(); web.free(); web = wasm.BrowserLab.restore(snapshot, true);
}
start();
try {
  for (const reverse of [false, true]) {
    const sender = reverse ? native : browser, receiver = reverse ? browser : native;
    const offer = await sender({ operation: 'Offer', production: true });
    const answer = await receiver({ operation: 'Join', bundle: offer.bundle });
    const accepted = await sender({ operation: 'Answer', id: offer.id, bundle: answer.bundle });
    assert.equal(accepted.code, answer.code);
    for (const peer of [sender, receiver]) await peer({ operation: 'Confirm', id: offer.id, code: accepted.code });
    let n = 0;
    for (const once of [false, true]) for (const password of [false, true]) {
      const operation_id = (++n).toString(16).padStart(32, '0');
      const { packet } = await sender({ operation: 'Send', id: offer.id, operation_id,
        text: 'Never disclose this in Inspect', created_at: 1, reply_to: null, one_time: once,
        ...(password ? { password: 'private words 123' } : {}) });
      const { receipt } = await receiver({ operation: 'Import', packet });
      const inspect = { operation: 'Inspect', id: offer.id, receipt };
      const expected = { protection_version: 1, one_time: once, password_protected: password, tap_required: once || password };
      assert.deepEqual(await sender({ ...inspect, receipt: operation_id }), expected, 'sender archive');
      const snapshot = web.snapshot();
      for (let i = 0; i < 2; i++) assert.deepEqual(await receiver(inspect), expected);
      assert.equal(web.snapshot(), snapshot, 'WASM inspection preserves snapshot exactly');
      // No Read: represents cancelled opening. Both peers restart against saved state.
      restore(); await stop(); start();
      assert.deepEqual(await receiver(inspect), expected);
      const read = { operation: 'Read', id: offer.id, receipt };
      if (password) {
        assert.deepEqual(await receiver(read), { password_required: true });
        await assert.rejects(receiver({ ...read, password: 'incorrect password' }));
        assert.deepEqual(await receiver(inspect), expected);
        read.password = 'private words 123';
      }
      assert.equal((await receiver(read)).text, 'Never disclose this in Inspect');
      if (once) {
        await assert.rejects(receiver(inspect));
        await assert.rejects(receiver({ operation: 'Import', packet }));
      } else assert.deepEqual(await receiver(inspect), expected, 'received archive');
    }
  }
  console.log('PASS: native/WASM authenticated inspection parity, all four policies, exact output, repeated queries, cancellation, wrong password, archive reads, consumed-once rejection and restart in both directions.');
} finally {
  web.free(); await stop(); await rm(directory, { recursive: true, force: true });
}
