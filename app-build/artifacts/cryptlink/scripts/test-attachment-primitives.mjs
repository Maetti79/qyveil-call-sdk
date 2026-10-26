// Pure helpers only; this does not qualify native image sending or viewing.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-attachments-'));
try {
  const root = new URL('../', import.meta.url).pathname;
  const outfile = path.join(dir, 'helpers.cjs');
  await build({ stdin: { contents: `
    export * from './lib/location-message';
    export * from './lib/image-attachments/crypto';
    export * from './lib/image-attachments/blocks';
  `, resolveDir: root, loader: 'ts' }, outfile, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent' });
  const h = createRequire(import.meta.url)(outfile);
  assert.equal(h.locationMessage(1, -2, false), 'Standort: 1.000000,-2.000000\nhttps://maps.apple.com/?ll=1.000000,-2.000000&q=1.000000,-2.000000');
  assert.match(h.locationMessage(90, 180, true), /^Location:/);
  for (const bad of [NaN, Infinity, 91]) assert.throws(() => h.locationMessage(bad, 1, true));
  assert.throws(() => h.locationMessage(1, 181, true));
  assert.equal(h.appendLocation('Hello', 'Location'), 'Hello\n\nLocation');
  assert.equal(h.appendLocation('', 'Location'), 'Location');
  assert.throws(() => h.appendLocation('x'.repeat(700), 'Location'));
  const location = h.locationMessage(1.23, -2.34, false);
  assert.equal(h.locationMapUrl(location, 'apple'), 'https://maps.apple.com/?ll=1.230000,-2.340000&q=1.230000,-2.340000');
  // Previously received coordinate messages also get a pin when opened.
  assert.equal(h.locationMapUrl('Location: 0,0\nhttps://maps.apple.com/?ll=0,0', 'apple'),
    'https://maps.apple.com/?ll=0.000000,0.000000&q=0.000000,0.000000');
  const nativeReader = await readFile(path.join(root, 'modules/cryptlink-guard/ios/CryptLinkPrivacyView.swift'), 'utf8');
  assert.match(nativeReader, /URLQueryItem\(name: "ll", value: coordinates\)/);
  assert.match(nativeReader, /URLQueryItem\(name: "q", value: coordinates\)/);
  assert.equal(h.locationMapUrl('Hello\n\n' + location, 'google'), 'https://www.google.com/maps/search/?api=1&query=1.230000,-2.340000');
  assert.equal(h.locationMapUrl('https://evil.example/?ll=1,2', 'apple'), null);
  assert.equal(h.locationMapUrl('Location: 91,2', 'apple'), null);
  assert.equal(h.locationMapUrl('Location: 1,181', 'apple'), null);
  assert.equal(h.locationMapUrl('Location: 1,2&redirect=evil', 'apple'), null);
  assert.deepEqual(h.resizedImageDimensions(4000, 3000), { width: 1600, height: 1200 });
  assert.deepEqual(h.resizedImageDimensions(300, 400), { width: 300, height: 400 });
  const binding = { connection: 'a'.repeat(32), message: 'b'.repeat(32),
    sender: 'c'.repeat(96), recipient: 'd'.repeat(96) };
  // Synthetic bytes test the cryptographic layer, not a valid JPEG decoder.
  const jpeg = new Uint8Array(33000).fill(42);
  jpeg.set([255, 216, 255, 192, 0, 17, 8, 4, 176, 6, 64, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]);
  jpeg.set([255, 217], jpeg.length - 2);
  const sealed = h.encryptImage(jpeg, 1600, 1200, binding, n => new Uint8Array(randomBytes(n)));
  assert.deepEqual(h.decryptImage(sealed.ciphertext, sealed.manifest, binding), jpeg);
  assert.equal(sealed.ciphertext.length, jpeg.length + 16);
  assert.notDeepEqual(h.encryptImage(jpeg, 1600, 1200, binding, n => new Uint8Array(randomBytes(n))).ciphertext, sealed.ciphertext);
  assert.throws(() => h.decryptImage(sealed.ciphertext, sealed.manifest, { ...binding, message: 'e'.repeat(32) }));
  assert.throws(() => h.decryptImage(sealed.ciphertext, { ...sealed.manifest, width: 1500 }, binding));
  const tampered = sealed.ciphertext.slice(); tampered[17] ^= 1;
  assert.throws(() => h.decryptImage(tampered, sealed.manifest, binding));
  assert.throws(() => h.encryptImage(jpeg, 1601, 1200, binding, n => new Uint8Array(randomBytes(n))));
  assert.throws(() => h.encryptImage(jpeg, 1600, 1200, binding, () => { throw new Error('No CSPRNG'); }));
  const assembler = new h.ImageBlockAssembler(sealed.ciphertext.length);
  assert.throws(() => assembler.finish());
  for (const index of assembler.missing().reverse()) {
    const block = h.imageBlock(sealed.ciphertext, index);
    assembler.accept(block); assembler.accept(block);
  }
  const conflicting = h.imageBlock(sealed.ciphertext, 0); conflicting[12] ^= 1;
  assert.throws(() => assembler.accept(conflicting));
  assert.deepEqual(assembler.finish(), sealed.ciphertext);
  assert.throws(() => assembler.accept(h.imageBlock(sealed.ciphertext, 0)));
  assert.throws(() => new h.ImageBlockAssembler(h.MAX_IMAGE_BYTES + 17));
  console.log('PASS: location text/limits; isolated image crypto/binding, resize dimensions and bounded binary blocks. Not an integrated image-transfer test.');
} finally { await rm(dir, { recursive: true, force: true }); }
