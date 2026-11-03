import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = await mkdtemp(path.join(os.tmpdir(), 'qyveil-remote-contacts-'));
let count = 0;
const check = (condition, label) => { assert.ok(condition, label); count++; };
try {
  for (const [name, entry] of [
    ['session', 'lib/remote-pairing/session.ts'],
    ['contacts', 'lib/remote-pairing/contact-pairing.ts'],
    ['rooms', '../api-server/src/remote-pairing/prototype.ts'],
  ]) await build({ entryPoints: [path.join(root, entry)], outfile: path.join(tmp, `${name}.mjs`),
    bundle: true, format: 'esm', platform: 'node' });
  const { PrototypeSession: Session } = await import(pathToFileURL(path.join(tmp, 'session.mjs')));
  const { ExperimentalContactPairing: Contact } = await import(pathToFileURL(path.join(tmp, 'contacts.mjs')));
  const { PrototypeRooms: Rooms, parsePrototypeInput: parse } = await import(pathToFileURL(path.join(tmp, 'rooms.mjs')));
  const source = await readFile(path.join(root, 'public/ratchet-wasm/qyveil_lab.js'), 'utf8');
  const wasm = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  await wasm.default({ module_or_path: await readFile(path.join(root, 'public/ratchet-wasm/qyveil_lab_bg.wasm')) });
  const live = new Set();
  const make = (alter = value => value) => {
    let time = 1000;
    const rooms = new Rooms(() => time, () => time), requests = [], engines = [], operations = [];
    const request = async input => {
      requests.push(structuredClone(input));
      return alter(structuredClone(rooms.handle(parse(input))), input);
    };
    const peers = ['a', 'b'].map(role => {
      const engine = new wasm.BrowserLab(true);
      engines.push(engine);
      const engineRequest = async input => {
        operations.push({ role, operation: input.operation });
        return JSON.parse(engine.request(JSON.stringify({ ...input, ...(input.operation === 'Offer' ? { production: true } : {}) })));
      };
      return new Session(request, () => new Uint8Array(randomBytes(32)), () => {},
        () => time, () => time, new Contact(engineRequest));
    });
    const env = { a: peers[0], b: peers[1], engines, requests, operations,
      advance: n => { time += n; },
      states: () => engines.map(e => JSON.parse(e.request(JSON.stringify({ operation: 'List' }))).connections),
      close: () => { peers.forEach(p => p.dispose()); engines.forEach(e => e.free()); live.delete(env); },
    };
    live.add(env);
    return env;
  };
  const exchange = async env => {
    await env.a.start();
    check(env.a.state.phase === 'waiting', 'A actively waits');
    await env.b.start(env.a.state.invitation);
    for (let n = 0; n < 8 && (env.a.state.phase !== 'verify' || env.b.state.phase !== 'verify'); n++) {
      await env.a.tick(); await env.b.tick();
    }
    check(env.a.state.phase === 'verify', `A verifies: ${env.a.state.error}`);
    check(env.b.state.phase === 'verify', `B verifies: ${env.b.state.error}`);
    check(env.states().every(peers => peers.length === 1 && !peers[0].confirmed && !peers[0].can_send), 'real MLS stays unconfirmed before both TANs');
    check(!env.operations.some(o => o.operation === 'Confirm'), 'no implicit confirmation during staging');
  };
  const happy = make();
  await exchange(happy);
  check(happy.requests.filter(r => r.action === 'payload').length === 2, 'one immutable encrypted artifact per side');
  check(happy.requests.filter(r => r.action === 'payload').every(r => /^[a-f0-9]+$/.test(r.payload) && !r.payload.includes('qyveil')), 'relay receives AEAD ciphertext, not public key bundles');
  const aTan = happy.a.state.tan, bTan = happy.b.state.tan;
  await happy.a.verify(bTan);
  check(!happy.operations.some(o => o.operation === 'Confirm'), 'one-sided TAN does not confirm MLS');
  await happy.b.verify(aTan);
  await happy.a.tick();
  check(happy.a.state.phase === 'complete' && happy.b.state.phase === 'complete', 'mutual TAN and context-bound receipts complete both sides');
  check(happy.states().every(peers => peers.length === 1 && peers[0].confirmed && peers[0].can_send), 'both real contacts can send');
  check(happy.states()[0][0].code === happy.states()[1][0].code, 'full MLS fingerprint agrees');
  const id = happy.states()[0][0].id;
  const sent = JSON.parse(happy.engines[0].request(JSON.stringify({ operation: 'Send', id,
    operation_id: randomBytes(16).toString('hex'), text: 'remote pairing test',
    created_at: Date.now(), reply_to: null, one_time: false, password: null })));
  const imported = JSON.parse(happy.engines[1].request(JSON.stringify({ operation: 'Import', packet: sent.packet })));
  check(typeof imported.receipt === 'string', 'first actual encrypted MLS message is received');

  const wrong = make();
  await exchange(wrong);
  for (let i = 0; i < 3; i++) await wrong.a.verify('!!!!!!!!');
  await wrong.b.tick();
  await new Promise(resolve => setImmediate(resolve));
  check(wrong.a.state.phase === 'error' && wrong.b.state.phase === 'error', 'three wrong attempts close both participants');
  check(!wrong.operations.some(o => o.operation === 'Confirm'), 'wrong TAN cannot authorize a real contact');
  check(wrong.states().every(peers => peers.length === 0), 'cancelled experiment removes only its unconfirmed staged state');

  const last = make();
  await exchange(last);
  await last.a.verify('!!!!!!!!'); await last.a.verify('!!!!!!!!');
  await last.a.verify(last.b.state.tan); await last.b.verify(last.a.state.tan); await last.a.tick();
  check(last.a.state.phase === 'complete' && last.b.state.phase === 'complete', 'correct third attempt succeeds');

  const expired = make();
  await exchange(expired); expired.advance(300001);
  await expired.a.tick(); await expired.b.tick();
  await new Promise(resolve => setImmediate(resolve));
  check(expired.states().every(peers => peers.length === 0), 'expiry removes staged contacts');
  check(!expired.operations.some(o => o.operation === 'Confirm'), 'expired TAN cannot confirm');

  const corrupt = make((snapshot, input) => {
    if (input.action === 'poll' && snapshot.role === 'a' && snapshot.b?.payload) {
      const value = snapshot.b.payload;
      snapshot.b.payload = value.slice(0, -1) + (value.endsWith('0') ? '1' : '0');
    }
    return snapshot;
  });
  await corrupt.a.start(); await corrupt.b.start(corrupt.a.state.invitation);
  for (let n = 0; n < 7; n++) { await corrupt.a.tick(); await corrupt.b.tick(); }
  await new Promise(resolve => setImmediate(resolve));
  check(!corrupt.operations.some(o => o.operation === 'Confirm'), 'modified encrypted Welcome never authorizes a contact');
  check(corrupt.states().every(peers => peers.length === 0), 'AEAD failure aborts and removes staged state');

  const downgrade = make(snapshot => { delete snapshot.mode; return snapshot; });
  await downgrade.a.start();
  check(downgrade.a.state.phase === 'error' && downgrade.states().every(peers => peers.length === 0), 'isolated-mode downgrade is not accepted');

  for (const env of live) {
    env.a.dispose(); env.b.dispose();
  }
  await new Promise(resolve => setImmediate(resolve));
  for (const env of [...live]) env.close();
  console.log(`PASS: experimental real-contact rendezvous (${count} checks), existing WASM engine; not native-device or PQ-authentication qualification.`);
} finally { await rm(tmp, { recursive: true, force: true }); }
