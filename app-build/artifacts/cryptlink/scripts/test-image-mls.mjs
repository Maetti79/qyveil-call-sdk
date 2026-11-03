import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { randomBytes } from 'node:crypto';
const root = new URL('../', import.meta.url);
const built = await build({ stdin: { contents: `export * from './lib/image-attachments/crypto'; export * from './lib/image-attachments/packet'; export * from './lib/file-attachments/crypto';`,
  resolveDir: root.pathname, loader: 'ts' }, bundle: true, write: false, platform: 'node', format: 'esm' });
const helpers = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));
const source = await readFile(new URL('public/ratchet-wasm/qyveil_lab.js', root), 'utf8');
const wasm = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
await wasm.default({ module_or_path: await readFile(new URL('public/ratchet-wasm/qyveil_lab_bg.wasm', root)) });
const A = new wasm.BrowserLab(true);
let B = new wasm.BrowserLab(true);
const core = (e, value) => {
  try { return JSON.parse(e.request(JSON.stringify(value))); }
  catch (error) { throw new Error(`MLS ${value.operation} rejected (automatic=${!!value.automatic}, password=${!!value.password})`, { cause: error }); }
};
try {
  const offer = core(A, { operation: 'Offer', production: true });
  const answer = core(B, { operation: 'Join', bundle: offer.bundle });
  const ready = core(A, { operation: 'Answer', id: offer.id, bundle: answer.bundle });
  core(A, { operation: 'Confirm', id: offer.id, code: ready.code });
  core(B, { operation: 'Confirm', id: offer.id, code: answer.code });
  const binding = core(A, { operation: 'TransportExport', id: offer.id });
  assert.equal(core(B, { operation: 'FileStatus' }).pending_file_version, 1);
  for (const kind of ['image', 'voice', 'file']) for (const [index, one_time, password] of [[0, false, undefined], [1, false, 'safe-test-pass'], [2, true, undefined], [3, true, 'safe-test-pass']]) {
    const message = (index + 1 + ['image','voice','file'].indexOf(kind) * 4).toString(16).repeat(32);
    const expected = { connection: offer.id, message, sender: binding.own, recipient: binding.peer };
    const jpeg = Uint8Array.from([255,216,255,192,0,17,8,0,1,0,1,3,1,17,0,2,17,0,3,17,0,255,217]);
    const sealed = kind !== 'image'
      ? helpers.encryptFile(jpeg, kind === 'voice' ? 'Qyveil-voice.m4a' : 'fixture.bin', expected,
        n => new Uint8Array(randomBytes(n)), kind === 'voice' ? 'audio/mp4' : 'application/octet-stream')
      : helpers.encryptImage(jpeg, 1, 1, expected, n => new Uint8Array(randomBytes(n)));
    const text = 'QYVEIL_IMAGE_V1\n' + JSON.stringify(sealed.manifest);
    assert.ok(text.length <= 700, `manifest ${text.length} chars must fit existing MLS message`);
    const req = { operation: 'Send', id: offer.id, operation_id: message, text, created_at: Date.now(), reply_to: null, one_time, password };
    const sent = core(A, req);
    assert.equal(core(A, req).packet, sent.packet, 'retry reuses same MLS ciphertext');
    assert.ok(!sent.packet.includes(sealed.manifest.key));
    const imported = core(B, { operation: 'Import', packet: sent.packet, received_at: Date.now() });
    const pending = core(B, { operation: 'List' }).connections[0].pending;
    const receipt = pending[pending.length - 1];
    if (one_time) assert.throws(() => core(B, { operation: 'CompleteMedia', id: offer.id, receipt }),
      'unopened media cannot be acknowledged');
    if (one_time || password) assert.equal(core(B, { operation: 'Read', id: offer.id, receipt, automatic: true }).tap_required, true);
    if (password) {
      assert.equal(core(B, { operation: 'Read', id: offer.id, receipt }).password_required, true);
      assert.throws(() => core(B, { operation: 'Read', id: offer.id, receipt, password: 'wrong-pass' }));
      if (one_time) assert.throws(() => core(B, { operation: 'CompleteMedia', id: offer.id, receipt }),
        'wrong password does not authorize media completion');
    }
    const opened = core(B, { operation: 'Read', id: offer.id, receipt, ...(password ? { password } : {}) });
    assert.equal(opened.text, text);
    assert.deepEqual((kind !== 'image' ? helpers.decryptFile : helpers.decryptImage)(sealed.ciphertext, JSON.parse(opened.text.split('\n')[1]),
      { connection: opened.connection, message: opened.id, sender: opened.sender, recipient: opened.recipient }), jpeg);
    if (one_time) {
      assert.equal(opened.media_pending, true);
      // Closing/locking/crashing before qualification leaves only the encrypted
      // archive. Restore the actual engine snapshot, then require the password again.
      const snapshot = B.snapshot(); B.free(); B = wasm.BrowserLab.restore(snapshot, true);
      if (password) {
        assert.equal(core(B, { operation: 'Read', id: offer.id, receipt }).password_required, true);
        assert.throws(() => core(B, { operation: 'Read', id: offer.id, receipt, password: 'wrong-pass' }));
      }
      assert.equal(core(B, { operation: 'Read', id: offer.id, receipt, ...(password ? { password } : {}) }).text, text);
      assert.equal(core(B, { operation: 'CompleteMedia', id: offer.id, receipt }).consumed, true);
      assert.throws(() => core(B, { operation: 'Read', id: offer.id, receipt, ...(password ? { password } : {}) }));
      assert.throws(() => core(B, { operation: 'Import', packet: sent.packet }));
      const consumedSnapshot = B.snapshot(); B.free(); B = wasm.BrowserLab.restore(consumedSnapshot, true);
      assert.throws(() => core(B, { operation: 'Read', id: offer.id, receipt, ...(password ? { password } : {}) }));
      assert.throws(() => core(B, { operation: 'Import', packet: sent.packet }));
    }
  }
  console.log('PASS real PQ MLS: image/voice/generic file manifests; normal/password/one-time/combined, encrypted snapshot restart before/after ack, wrong password, exact retry and replay rejection. Synthetic bytes, not device evidence.');
} finally { A.free(); B.free(); }
