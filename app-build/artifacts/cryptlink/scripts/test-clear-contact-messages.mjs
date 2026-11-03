import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react'), { act, create } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const root = new URL('../', import.meta.url);
const temp = await mkdtemp(path.join(tmpdir(), 'qyveil-clear-contact-'));
const wasmSource = await readFile(new URL('public/ratchet-wasm/qyveil_lab.js', root), 'utf8');
const wasm = await import('data:text/javascript;base64,' + Buffer.from(wasmSource).toString('base64'));
await wasm.default({ module_or_path: await readFile(new URL('public/ratchet-wasm/qyveil_lab_bg.wasm', root)) });
const A = new wasm.BrowserLab(true), B = new wasm.BrowserLab(true), C = new wasm.BrowserLab(true);
const request = (engine, value) => {
  try { return JSON.parse(engine.request(JSON.stringify(value))); }
  catch (cause) { throw new Error(`Clear-history fixture: ${value.operation}`, { cause }); }
};
const peer = id => request(A, { operation: 'List' }).connections.find(value => value.id === id);
const messages = id => new Set([...peer(id).pending, ...peer(id).archives]);
function pair(other) {
  const offer = request(A, { operation: 'Offer', production: true });
  const answer = request(other, { operation: 'Join', bundle: offer.bundle });
  const ready = request(A, { operation: 'Answer', id: offer.id, bundle: answer.bundle });
  request(A, { operation: 'Confirm', id: offer.id, code: ready.code });
  request(other, { operation: 'Confirm', id: offer.id, code: answer.code });
  return offer.id;
}
let serial = 0, tree;
function send(from, to, id) {
  const result = request(from, { operation: 'Send', id, operation_id: (++serial).toString(16).padStart(32, '0'),
    text: `message ${serial}`, created_at: 1793260000000 + serial });
  const received = request(to, { operation: 'Import', packet: result.packet, received_at: 1793260000000 + serial });
  return { ...result, receipt: received.receipt };
}
try {
  const output = path.join(temp, 'clear.cjs');
  const stubs = {
    'react-native': "export const View='View',Modal='Modal',AppState={addEventListener:()=>({remove(){}})};",
    '@/hooks/useColors': 'export const useColors=()=>({});',
    './ui': "export const Action='Action',AppText='Text',Notice='Notice';",
  };
  await build({
    stdin: { contents: `export {clearContactMessages} from './lib/clear-contact-messages';
      export {ClearContactMessagesAction} from './components/ClearContactMessagesAction';`, resolveDir: root.pathname },
    outfile: output, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
    plugins: [{ name: 'platform-fixtures', setup(b) {
      b.onResolve({ filter: /^react(?:\/.*)?$/ }, args => ({ path: require.resolve(args.path), external: true }));
      b.onResolve({ filter: /.*/ }, args => args.path in stubs ? { path: args.path, namespace: 'fixture' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: stubs[args.path], loader: 'js' }));
    } }],
  });
  const { clearContactMessages, ClearContactMessagesAction } = require(output);
  const id = pair(B), other = pair(C);
  const outgoing = send(A, B, id);
  const incoming = send(B, A, id);
  request(A, { operation: 'Read', id, receipt: incoming.receipt });
  send(A, C, other);
  const pairing = { bundle: peer(id).bundle, confirmed: peer(id).confirmed };
  const operations = [];
  const coreRequest = async value => { operations.push(value); return request(A, value); };
  assert.equal(await clearContactMessages(id, coreRequest), 2);
  assert.equal(messages(id).size, 0);
  assert.equal(messages(other).size, 1);
  assert.equal(peer(id).bundle, pairing.bundle);
  assert.equal(peer(id).confirmed, pairing.confirmed);
  assert.ok(operations.every(value => ['List', 'DeleteMessage'].includes(value.operation)));
  // Deleted ciphertext cannot recreate history; pairing can receive fresh messages.
  try { request(A, { operation: 'Import', packet: incoming.packet, received_at: 1793260001000 }); } catch {}
  assert.equal(messages(id).size, 0);
  const fresh = send(B, A, id);
  assert.ok(request(A, { operation: 'Read', id, receipt: fresh.receipt }).text);
  send(A, B, id);
  let arrived = false, arrival;
  assert.equal(await clearContactMessages(id, async value => {
    const result = request(A, value);
    if (value.operation === 'DeleteMessage' && !arrived) { arrived = true; arrival = send(B, A, id); }
    return result;
  }), 2);
  assert.deepEqual([...messages(id)], [arrival.receipt], 'Concurrent arrivals remain outside the confirmed snapshot');
  send(A, B, id);
  let deletes = 0;
  await assert.rejects(() => clearContactMessages(id, async value => {
    if (value.operation === 'DeleteMessage' && ++deletes === 2) throw new Error('storage unavailable');
    return request(A, value);
  }));
  assert.equal(messages(id).size, 1, 'A partial failure is not silently rolled back or reported as success');
  await assert.rejects(() => clearContactMessages(id, coreRequest, () => false));
  assert.equal(messages(id).size, 1, 'Cancellation before confirmation mutates nothing');
  await assert.rejects(() => clearContactMessages('missing', coreRequest));
  await clearContactMessages(id, coreRequest);
  assert.equal(await clearContactMessages(id, coreRequest), 0);
  assert.equal(messages(other).size, 1);
  const visible = Array.from({ length: 100 }, (_, index) => `message-${index}`);
  const batch = [];
  assert.equal(await clearContactMessages('full', async value => {
    batch.push(value);
    return value.operation === 'List' ? { connections: [{
      id: 'full', pending: visible.slice(0, 50), archives: visible,
      outbox: ['direction-only-marker'],
    }] } : {};
  }), 100);
  assert.equal(batch.length, 101, 'Delete each visible message once, never classification-only metadata');
  assert.ok(batch.slice(1).every(value => value.id === 'full' && visible.includes(value.message)));
  let confirmations = 0, finish;
  await act(async () => { tree = create(React.createElement(ClearContactMessagesAction, {
    english: false, disabled: false, onConfirm: () => { confirmations++; return new Promise(resolve => { finish = resolve; }); },
  })); });
  const get = id => tree.root.findAllByProps({ testID: id }).find(node => typeof node.type === 'string');
  await act(async () => get('contact-clear-messages').props.onPress());
  assert.equal(tree.root.findByType('Modal').props.visible, true);
  await act(async () => get('contact-clear-messages-cancel').props.onPress());
  assert.equal(tree.root.findByType('Modal').props.visible, false);
  assert.equal(confirmations, 0);
  await act(async () => {
    get('contact-clear-messages').props.onPress();
    get('contact-clear-messages-confirm').props.onPress();
    get('contact-clear-messages-confirm').props.onPress();
  });
  assert.equal(confirmations, 1, 'Double tap starts deletion only once');
  assert.equal(get('contact-clear-messages-cancel').props.disabled, true);
  await act(async () => finish(true));
  assert.equal(tree.root.findByType('Modal').props.visible, false);
  await act(async () => tree.update(React.createElement(ClearContactMessagesAction, {
    english: true, disabled: false, onConfirm: async () => false,
  })));
  await act(async () => get('contact-clear-messages').props.onPress());
  await act(async () => get('contact-clear-messages-confirm').props.onPress());
  assert.match(JSON.stringify(tree.toJSON()), /Deletion did not finish/);
  assert.equal(tree.root.findByType('Modal').props.visible, true);
  const adapter = await readFile(new URL('lib/ratchet-lab.ts', root), 'utf8');
  assert.match(adapter, /request\.operation === 'DeleteMessage'[\s\S]*?await removeImages\(request\.id, request\.message\)/);
  const screen = await readFile(new URL('components/RatchetScreen.tsx', root), 'utf8');
  assert.match(screen, /<ClearContactMessagesAction key=\{p\.id\}/,
    'Switching contacts must discard any previous contact confirmation');
  console.log('PASS: actual MLS core clears only this contact, preserves pairing/replay/other contacts/new arrivals; modal cancel, double-tap and partial-failure handling.');
} finally {
  if (tree) await act(async () => tree.unmount());
  A.free(); B.free(); C.free();
  await rm(temp, { recursive: true, force: true });
}
