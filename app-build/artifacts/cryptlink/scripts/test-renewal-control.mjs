// Real WASM/core behavior plus a strict native-response fixture for the JS API.
// Not CocoaPods, Apple Keychain, physical-device or background qualification.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const root = new URL('../', import.meta.url);
const source = await readFile(new URL('public/ratchet-wasm/qyveil_lab.js', root), 'utf8');
const wasm = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
await wasm.default({ module_or_path: await readFile(new URL('public/ratchet-wasm/qyveil_lab_bg.wasm', root)) });
const a = new wasm.BrowserLab(true), b = new wasm.BrowserLab(true);
const request = (peer, value) => JSON.parse(peer.request(JSON.stringify(value)));
try {
  const initial = a.snapshot();
  assert.deepEqual(request(a, { operation: 'ControlStatus' }), { control_processing_version: 1 });
  assert.equal(a.snapshot(), initial);
  const offer = request(a, { operation: 'Offer', production: true });
  const answer = request(b, { operation: 'Join', bundle: offer.bundle });
  const accepted = request(a, { operation: 'Answer', id: offer.id, bundle: answer.bundle });
  const id = offer.id;
  for (const peer of [a, b]) request(peer, { operation: 'Confirm', id, code: accepted.code });
  let n = 0;
  for (const once of [false, true]) for (const password of [false, true]) {
    const sent = request(a, { operation: 'Send', id, operation_id: (++n).toString(16).padStart(32, '0'),
      text: 'never returned by ProcessControl', created_at: 1, reply_to: null, one_time: once,
      ...(password ? { password: 'test words only' } : {}) });
    const { receipt } = request(b, { operation: 'Import', packet: sent.packet });
    assert.match(receipt, /^[a-f0-9]{96}$/);
    const before = b.snapshot();
    assert.throws(() => request(b, { operation: 'ProcessControl', id, receipt }));
    assert.equal(b.snapshot(), before, 'rejection cannot mutate the snapshot or consume a message');
    assert.equal(request(b, { operation: 'Read', id, receipt,
      ...(password ? { password: 'test words only' } : {}) }).text, 'never returned by ProcessControl');
  }
  const sent = request(a, { operation: 'Send', id, operation_id: 'a'.repeat(32),
    text: 'unread before commit', created_at: 1, reply_to: null });
  const incoming = request(b, { operation: 'Import', packet: sent.packet });
  const update = request(a, { operation: 'UpdateKeys', id, operation_id: 'b'.repeat(32) });
  const { receipt } = request(b, { operation: 'Import', packet: update.packet });
  const before = b.snapshot();
  assert.throws(() => request(b, { operation: 'ProcessControl', id, receipt }));
  assert.equal(b.snapshot(), before);
  request(b, { operation: 'Read', id, receipt: incoming.receipt });
  const commit = request(b, { operation: 'ProcessControl', id, receipt });
  assert.deepEqual(Object.keys(commit).sort(), ['ack_id', 'control', 'control_processing_version', 'processed']);
  assert.equal(commit.control, 'commit');
  const ack = request(b, { operation: 'Resend', id, message: commit.ack_id });
  const imported = request(a, { operation: 'Import', packet: ack.packet });
  assert.deepEqual(request(a, { operation: 'ProcessControl', id, receipt: imported.receipt }),
    { control_processing_version: 1, processed: true, control: 'ack' });
} finally { a.free(); b.free(); }

const bundled = await build({
  entryPoints: [new URL('lib/renewal-control.ts', root).pathname],
  bundle: true, write: false, format: 'esm', platform: 'node',
  plugins: [{ name: 'control-bridge-fixture', setup(builder) {
    builder.onResolve({ filter: /^\.\/ratchet-lab$/ }, () => ({ path: 'bridge', namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
      contents: 'export const labRequest = (...args) => globalThis.__renewalEngine(...args);',
    }));
  } }],
});
const { processRenewalControl } = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));
let calls = [], response;
globalThis.__renewalEngine = async (input, production) => {
  assert.equal(production, true);
  calls.push(input);
  return response(input);
};
const id = 'a'.repeat(32), receipt = 'b'.repeat(96);
try {
  for (const status of [null, {}, { control_processing_version: 0 }, { control_processing_version: 1, text: 'unexpected' }]) {
    calls = []; response = async () => status;
    await assert.rejects(processRenewalControl(id, receipt));
    assert.deepEqual(calls, [{ operation: 'ControlStatus' }]);
  }
  for (const result of [
    { control_processing_version: 1, processed: false },
    { control_processing_version: 1, processed: true, control: 'ack' },
    { control_processing_version: 1, processed: true, control: 'commit', ack_id: 'c'.repeat(32) },
  ]) {
    response = async input => input.operation === 'ControlStatus' ? { control_processing_version: 1 } : result;
    const value = await processRenewalControl(id, receipt);
    assert.equal(value.processed, result.processed);
    assert.equal(value.control, result.control);
  }
  for (const result of [
    { text: 'must never escape' },
    { control_processing_version: 1, processed: true, control: 'ack', text: 'must never escape' },
    { control_processing_version: 1, processed: true, control: 'commit', ack_id: 'invalid' },
    { control_processing_version: 1, processed: true, control: 'text' },
  ]) {
    response = async input => input.operation === 'ControlStatus' ? { control_processing_version: 1 } : result;
    await assert.rejects(processRenewalControl(id, receipt));
  }
  calls = [];
  await assert.rejects(processRenewalControl('bad', receipt));
  assert.equal(calls.length, 0);
  calls = []; response = async () => { throw Error('old native build'); };
  await assert.rejects(processRenewalControl(id, receipt), /old native build/);
  assert.deepEqual(calls, [{ operation: 'ControlStatus' }], 'no Read or unsafe capability fallback');
} finally { delete globalThis.__renewalEngine; }
console.log('PASS: real-WASM control-only renewal, all protection combinations stay closed, unread gating, strict JS capability/result validation and no Read fallback. Scheduling is tested separately.');
