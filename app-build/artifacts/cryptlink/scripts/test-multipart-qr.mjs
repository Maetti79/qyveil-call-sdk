import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { encodeParts, Reassembler } from '../crypto/mls-qualification/transport/qualification.mjs';

const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const qrRequire = createRequire(require.resolve('react-native-qrcode-svg'));
const QRCode = qrRequire('qrcode');
const temp = await mkdtemp(path.join(tmpdir(), 'qyveil-multipart-'));
try {
  const output = path.join(temp, 'runtime.mjs');
  await build({ entryPoints: [path.join(root, 'crypto/mls-qualification/transport/qr-runtime.ts')],
    outfile: output, bundle: true, platform: 'node', format: 'esm' });
  const { FIXTURES, LIMITS, makeSyntheticTransfer, syntheticBytes, parsePart, Receiver, LabSession } =
    await import(pathToFileURL(output));
  const id = n => n.toString(16).padStart(32, '0');
  let cases = 0;
  const check = (name, fn) => { fn(); cases++; console.log(`PASS: ${name}`); };
  const corrupt = frame => {
    const f = frame.split(':');
    const bytes = Buffer.from(f[9], 'base64url'); bytes[0] ^= 1;
    f[9] = bytes.toString('base64url'); return f.join(':');
  };
  check('all seven fixtures match Node framing and reassemble reversed, both implementations', () => {
    for (const fixture of FIXTURES) {
      const transfer = makeSyntheticTransfer(fixture.name, id(1));
      const bytes = Buffer.from(syntheticBytes(fixture.size));
      assert.deepEqual(transfer.frames, encodeParts(bytes, fixture.kind, id(1)));
      const runtime = new Receiver(), reference = new Reassembler();
      let result, referenceResult;
      for (const frame of [...transfer.frames].reverse()) {
        assert.ok(frame.length <= 960);
        result = runtime.accept(frame); referenceResult = reference.accept(frame);
      }
      assert.equal(result.state, 'complete'); assert.equal(result.size, fixture.size);
      assert.equal(result.digest, createHash('sha256').update(bytes).digest('hex'));
      assert.deepEqual(referenceResult.payload, bytes);
      assert.equal('payload' in result, false, 'UI must never receive opaque payload');
      assert.equal(runtime.usage().buffered, 0);
    }
  });
  check('missing indices, interleaved IDs, duplicates and immutable deadline', () => {
    let now = 0;
    const r = new Receiver(() => now);
    const a = makeSyntheticTransfer('kp', id(1)), b = makeSyntheticTransfer('welcome', id(2));
    r.accept(a.frames[2]); r.accept(b.frames[0]);
    now = 119999;
    assert.equal(r.accept(a.frames[2]).state, 'duplicate');
    const state = r.status()[0];
    assert.deepEqual(state.missing, [1, 2, 4, 5]); assert.equal(state.received, 1);
    assert.equal(state.remainingMs, 1);
    now = 120000;
    assert.deepEqual(r.status(), []);
    r.accept(a.frames[0]);
    assert.equal(r.status()[0].received, 1, 'late part must not resurrect old chunks');
  });
  check('metadata conflicts preserve original; conflicting duplicate discards only that ID', () => {
    const r = new Receiver();
    const a = makeSyntheticTransfer('kp', id(1)), b = makeSyntheticTransfer('welcome', id(2));
    r.accept(a.frames[0]); r.accept(b.frames[0]);
    assert.throws(() => r.accept(a.frames[1].replace(':kp:', ':control:')), /metadata conflict/);
    assert.equal(r.status()[0].received, 1);
    assert.throws(() => r.accept(corrupt(a.frames[0])), /Conflicting duplicate/);
    assert.deepEqual(r.status().map(s => s.id), [id(2)]);
  });
  check('full digest failure and non-synthetic input discarded', () => {
    const r = new Receiver();
    const a = makeSyntheticTransfer('kp', id(1));
    const frames = [...a.frames]; frames[0] = corrupt(frames[0]);
    for (const frame of frames.slice(0, -1)) r.accept(frame);
    assert.throws(() => r.accept(frames.at(-1)), /Digest mismatch/);
    assert.deepEqual(r.status(), []);
    const unknown = encodeParts(Buffer.alloc(2662, 9), 'kp', id(2));
    for (const frame of unknown.slice(0, -1)) r.accept(frame);
    assert.throws(() => r.accept(unknown.at(-1)), /Not a recognized synthetic fixture/);
  });
  check('two full reservations, third refused, cancellation releases capacity', () => {
    const r = new Receiver();
    for (const n of [1, 2]) r.accept(makeSyntheticTransfer('ceiling', id(n)).frames[0]);
    assert.deepEqual(r.usage(), { sessions: 2, reserved: 131072, buffered: 1200 });
    assert.throws(() => r.accept(makeSyntheticTransfer('kp', id(3)).frames[0]), /busy/);
    r.cancel(id(1)); r.accept(makeSyntheticTransfer('kp', id(3)).frames[0]);
    r.clear(); assert.equal(r.usage().reserved, 0);
  });
  check('bounded canonical parser rejects malformed frames before storage', () => {
    const r = new Receiver(), frame = makeSyntheticTransfer('kp', id(1)).frames[0];
    const fields = frame.split(':');
    const change = (i, value) => fields.map((v, n) => n === i ? value : v).join(':');
    for (const bad of [
      frame + ' ', 'x'.repeat(961), frame.slice(0, -1), `\ufeff${frame}`, frame + ':extra',
      change(1, '2'), change(2, '1'), change(3, 'key'), change(4, id(1).toUpperCase() + 'A'),
      change(5, 'a'.repeat(63)), change(6, '02662'), change(6, '65537'),
      change(7, '110'), change(8, '0'), change(8, '6'), change(9, fields[9] + '='),
    ]) assert.throws(() => r.accept(bad));
    assert.deepEqual(r.status(), []);
    const last = makeSyntheticTransfer('kp', id(1)).frames.at(-1).split(':');
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const tail = last[9].at(-1);
    last[9] = last[9].slice(0, -1) + alphabet[alphabet.indexOf(tail) + 1];
    assert.throws(() => parsePart(last.join(':')), /encoding/);
  });
  check('clock rollback fails closed, exact deadline swept without scans', () => {
    let now = 10;
    const r = new Receiver(() => now);
    r.accept(makeSyntheticTransfer('kp', id(1)).frames[0]);
    now = 9; assert.throws(() => r.status(), /Monotonic/);
    now = 10; assert.deepEqual(r.status(), []);
    r.accept(makeSyntheticTransfer('kp', id(1)).frames[0]);
    now += LIMITS.lifetimeMs; assert.equal(r.usage().sessions, 0);
  });
  check('close, cancel, lock/background and late callback cannot reopen scanner; sender expires', () => {
    let now = 0;
    const lab = new LabSession(() => now), part = makeSyntheticTransfer('kp', id(1)).frames[0];
    assert.throws(() => lab.accept(part), /closed/);
    for (const method of ['closeScanner', 'reset', 'foregroundLost']) {
      lab.openScanner(); lab.accept(part);
      lab[method]();
      assert.equal(lab.active, false); assert.deepEqual(lab.receiver.status(), []);
      assert.throws(() => lab.accept(part), /closed/);
      lab.startSender('kp', id(1)); lab[method](); assert.equal(lab.sender, null);
    }
    lab.startSender('kp', id(1)); const frames = [...lab.sender.frames];
    now = 119999; assert.equal(lab.senderRemainingMs(), 1);
    assert.deepEqual(lab.sender.frames, frames, 'manual retry keeps exact frames');
    now = 120000; assert.equal(lab.senderRemainingMs(), 0); assert.equal(lab.sender, null);
    lab.openScanner(); assert.deepEqual(lab.receiver.status(), []);
  });
  check('real QR encoder generates every fixture frame at error correction M', () => {
    for (const fixture of FIXTURES) {
      for (const frame of makeSyntheticTransfer(fixture.name, id(1)).frames) {
        const qr = QRCode.create(frame, { errorCorrectionLevel: 'M' });
        assert.ok(qr.modules.size > 0 && qr.modules.size <= 177);
      }
    }
  });
  console.log(`${cases} groups passed. Synthetic/runtime evidence ONLY; no camera/device qualification.`);
} finally { await rm(temp, { recursive: true, force: true }); }
