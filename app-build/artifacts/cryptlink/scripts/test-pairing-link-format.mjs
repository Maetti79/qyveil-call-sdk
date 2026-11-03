import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const root = new URL('../', import.meta.url);
const lab = await readFile(new URL('lib/ratchet-lab.ts', root), 'utf8');
const kit = await readFile(new URL('components/pairing/kit.tsx', root), 'utf8');
function actualFunction(source, name) {
  const match = source.match(new RegExp(`export function ${name}\\([\\s\\S]*?\\n}`));
  assert.ok(match, `Find the actual ${name} implementation`);
  return match[0];
}
// Exercise the actual link and scanner validators without loading React Native
// UI/media. No substitute parsing or cryptography is used.
const compiled = await build({
  stdin: { resolveDir: new URL('.', root).pathname, loader: 'ts', contents: `
    import { inspectPacket as inspect } from './lib/ratchet-packet';
    import { isImagePacket, parseImagePacket } from './lib/image-attachments/packet';
    export { pairingFrames, PairingCollector } from './lib/pairing-frames';
    export class Hint extends Error {}
    ${lab.match(/export const MAX_LAB_LINK = [^;]+;/)[0]}
    ${actualFunction(lab, 'labLink')}
    ${actualFunction(lab, 'unpackLabInput')}
    ${actualFunction(kit, 'readLink')}
  ` },
  bundle: true, write: false, platform: 'node', format: 'esm', logLevel: 'silent',
});
const api = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`);
const generated = await readFile(new URL('public/ratchet-wasm/qyveil_lab.js', root), 'utf8');
const wasm = await import(`data:text/javascript;base64,${Buffer.from(generated).toString('base64')}`);
await wasm.default({ module_or_path: await readFile(new URL('public/ratchet-wasm/qyveil_lab_bg.wasm', root)) });
const a = new wasm.BrowserLab(true), b = new wasm.BrowserLab(true);
const request = (engine, command) => JSON.parse(engine.request(JSON.stringify(command)));
const tr = (_de, en) => en;
function scan(raw) {
  const link = api.labLink(raw, true);
  assert.ok(link.startsWith('cryptlink://message?packet='));
  const frames = api.pairingFrames(link);
  assert.ok(frames.length > 1, 'Real PQ pairing needs multipart QR');
  const collector = new api.PairingCollector();
  let assembled;
  for (const frame of frames.slice().reverse()) assembled = collector.accept(frame, 1);
  assert.equal(assembled, link);
  return { ...api.readLink(assembled, true, tr), link };
}
try {
  const offer = request(a, { operation: 'Offer', production: true });
  const scannedOffer = scan(offer.bundle);
  assert.equal(scannedOffer.info.kind, 'offer');
  assert.equal(scannedOffer.raw, offer.bundle);
  const answer = request(b, { operation: 'Join', bundle: scannedOffer.raw });
  const scannedAnswer = scan(answer.bundle);
  assert.equal(scannedAnswer.info.kind, 'answer');
  assert.equal(scannedAnswer.info.connection, offer.id);
  const accepted = request(a, { operation: 'Answer', id: offer.id, bundle: scannedAnswer.raw });
  for (const engine of [a, b]) request(engine, { operation: 'Confirm', id: offer.id, code: accepted.code });
  const sent = request(a, { operation: 'Send', id: offer.id, operation_id: 'a'.repeat(32),
    text: 'Web / iPhone QR format regression', created_at: Date.now(), reply_to: null });
  const message = api.readLink(api.labLink(sent.packet, true), true, tr);
  assert.equal(message.info.kind, 'message', 'Current links also work for message imports');
  const imported = request(b, { operation: 'Import', packet: message.raw });
  assert.ok(JSON.stringify(request(b, { operation: 'Read', id: offer.id, receipt: imported.receipt })).includes('Web / iPhone QR format regression'));
  assert.throws(() => api.readLink(api.labLink(offer.bundle), true, tr), /development preview/);
  assert.throws(() => api.readLink(scannedOffer.link, false, tr), /iPhone app/);
  for (const bad of [
    scannedOffer.link.replace('message?', 'ratchet?'),
    scannedOffer.link.replace('cryptlink:', 'https:'),
    scannedOffer.link + '&packet=duplicate',
    scannedOffer.link + '&extra=1',
    scannedOffer.link + '#fragment',
    scannedOffer.link.replace('message?', 'attacker@message?'),
    scannedOffer.link.replace('message?', 'message/other?'),
    'cryptlink://message?packet=%7Bbroken',
  ]) assert.throws(() => api.readLink(bad, true, tr), 'Reject obsolete, malformed or ambiguous links');
} finally { a.free(); b.free(); }
console.log('PASS: current pairing links, real multipart QR offer/answer, PQ confirmation and message delivery; invalid links and isolated preview remain rejected. Not native-camera evidence.');
