// Real WASM + actual worker dispatcher; storage failures injected in a mock.
// Real IndexedDB/Web Locks persistence is covered by browser testing.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import vm from 'node:vm';
const root = new URL('../', import.meta.url);
const source = await readFile(new URL('public/ratchet-wasm/qyveil_lab.js', root), 'utf8');
const wasm = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
await wasm.default({ module_or_path: await readFile(new URL('public/ratchet-wasm/qyveil_lab_bg.wasm', root)) });
const output = await build({
  entryPoints: [new URL('public/ratchet-wasm/worker.js', root).pathname],
  bundle: true, write: false, format: 'iife', platform: 'browser',
  define: { 'import.meta.url': JSON.stringify('https://fixture.invalid/ratchet-wasm/worker.js') },
  plugins: [{ name: 'injected-storage', setup(b) {
    b.onResolve({ filter: /^\.\/(storage|qyveil_lab)\.js(\?.*)?$/ }, a => ({ path: a.path, namespace: 'mock' }));
    b.onLoad({ filter: /.*/, namespace: 'mock' }, a => ({ contents: a.path.includes('storage')
      ? `export const loadSnapshot=globalThis.store.load,saveSnapshot=globalThis.store.save,eraseSnapshot=globalThis.store.erase;`
      : `export const BrowserLab=globalThis.BrowserLab; export default async()=>{};` }));
  }}],
});
const saved = new Map();
let failSave = false, holdSave = null, saves = 0;
const store = {
  load: async mode => saved.has(mode) ? { snapshot: saved.get(mode) } : null,
  save: async (mode, snapshot) => {
    saves++;
    if (holdSave) await holdSave;
    if (failSave) throw new Error('injected commit failure');
    saved.set(mode, snapshot);
  },
  erase: async mode => saved.delete(mode),
};
let resolveReply, replies = [];
const self = {
  navigator: { locks: { request: async (_name, work) => work() } },
  postMessage: message => { replies.push(message); resolveReply?.(message); },
};
vm.runInNewContext(output.outputFiles[0].text, { self, store, BrowserLab: wasm.BrowserLab, URL });
let id = 0;
function request(value) {
  return new Promise(resolve => {
    resolveReply = resolve;
    self.onmessage({ data: { id: ++id, production: true, request: JSON.stringify(value) } });
  });
}
failSave = true;
const rejected = await request({ operation: 'Offer' });
assert.ok(rejected.error);
assert.equal(rejected.result, undefined);
assert.equal(saved.size, 0);
failSave = false;
const empty = JSON.parse((await request({ operation: 'List' })).result);
assert.deepEqual(empty.connections, []);
let commit;
holdSave = new Promise(resolve => { commit = resolve; });
const before = replies.length;
const pending = request({ operation: 'Offer' });
await new Promise(resolve => setTimeout(resolve, 25));
assert.equal(replies.length, before, 'no result before commit');
commit(); holdSave = null;
const offered = JSON.parse((await pending).result);
assert.ok(offered.id);
const committed = saved.get('messages-pq3');
failSave = true;
assert.ok((await request({ operation: 'Rename', id: offered.id, name: 'not committed' })).error);
assert.equal(saved.get('messages-pq3'), committed, 'failed commit leaves durable state unchanged');
failSave = false;
const list = JSON.parse((await request({ operation: 'List' })).result).connections;
assert.equal(list.length, 1);
assert.notEqual(list[0].name, 'not committed');
const other = new wasm.BrowserLab(true);
const peer = value => JSON.parse(other.request(JSON.stringify(value)));
try {
  const previousSaves = saves, previousSnapshot = saved.get('messages-pq3');
  failSave = true;
  for (const operation of ['FileStatus', 'ControlStatus']) {
    const status = await request({ operation });
    assert.equal(status.error, undefined);
    assert.deepEqual(JSON.parse(status.result), operation === 'FileStatus'
      ? { pending_file_version: 1 } : { control_processing_version: 1 });
  }
  assert.equal(saves, previousSaves, 'capability checks must not attempt snapshot writes');
  assert.equal(saved.get('messages-pq3'), previousSnapshot);
  failSave = false;
  const answer = peer({ operation: 'Join', bundle: offered.bundle });
  const accepted = JSON.parse((await request({ operation: 'Answer', id: offered.id, bundle: answer.bundle })).result);
  peer({ operation: 'Confirm', id: offered.id, code: accepted.code });
  await request({ operation: 'Confirm', id: offered.id, code: accepted.code });
  const statusSaves = saves, statusSnapshot = saved.get('messages-pq3');
  failSave = true;
  const renewalStatus = await request({ operation: 'RenewalStatus', id: offered.id });
  assert.equal(renewalStatus.error, undefined);
  assert.equal(JSON.parse(renewalStatus.result).renewal_reservation_version, 2);
  assert.equal(saves, statusSaves, 'reservation status must not attempt a storage write');
  assert.equal(saved.get('messages-pq3'), statusSnapshot);
  failSave = false;
  let n = 0;
  for (const once of [false,true]) for (const password of [false,true]) {
    const { packet } = peer({ operation: 'Send', id: offered.id, operation_id: (++n).toString(16).padStart(32,'0'),
      text: 'hidden from metadata', created_at: 1, reply_to: null, one_time: once,
      ...(password ? { password: 'private words 123' } : {}) });
    const { receipt } = JSON.parse((await request({ operation: 'Import', packet })).result);
    const inspect = { operation: 'Inspect', id: offered.id, receipt };
    const previousSaves = saves, previous = saved.get('messages-pq3');
    failSave = true;
    for (let i=0;i<2;i++) {
      const response = await request(inspect);
      assert.equal(response.error,undefined);
      assert.deepEqual(JSON.parse(response.result),{ protection_version:1,one_time:once,password_protected:password,tap_required:once||password });
      assert.equal(saved.get('messages-pq3'),previous);
      assert.equal(saves,previousSaves,'inspection must never attempt a storage write');
    }
    failSave = false;
    const read = { operation:'Read',id:offered.id,receipt,...(password?{password:'private words 123'}:{}) };
    assert.equal(JSON.parse((await request(read)).result).text,'hidden from metadata');
    if(once)assert.ok((await request(inspect)).error);
  }
} finally { other.free(); }
console.log('PASS: real-WASM worker commit boundary, failed writes, read-only inspection/capability checks without snapshot writes, exact protection-only output for all combinations and consumed-once rejection.');
