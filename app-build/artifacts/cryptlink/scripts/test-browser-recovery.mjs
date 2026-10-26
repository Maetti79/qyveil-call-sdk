// Actual adapter, simulated worker transport and clock. Real WASM mode isolation
// is covered separately by test-audit-fixes.mjs.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const result = await build({
  entryPoints: [path.join(root, 'lib/browser-ratchet.ts')],
  bundle: true, write: false, platform: 'node', format: 'cjs',
  define: { __DEV__: 'true' },
  plugins: [{ name: 'web-platform', setup(b) {
    b.onResolve({ filter: /^react-native$/ }, () => ({ path: 'platform', namespace: 'test' }));
    b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: "export const Platform = { OS: 'web' };" }));
  }}],
});
function harness() {
  const workers = [], timers = new Map(), listeners = new Set();
  let timerID = 0;
  class Worker {
    constructor() { this.messages = []; this.hold = false; this.terminated = false; workers.push(this); }
    postMessage(data) {
      if (this.throwSend) throw new Error('Simulated postMessage failure');
      this.messages.push(data);
      if (!this.hold) queueMicrotask(() => this.reply(data));
    }
    reply(data) { if (!this.terminated) this.onmessage({ data: { id: data.id, result: '{}' } }); }
    terminate() { this.terminated = true; }
  }
  const context = {
    module: { exports: {} }, Worker, URL, process: { env: {} },
    window: { location: { origin: 'https://test.invalid' },
      addEventListener: (_, f) => listeners.add(f),
      removeEventListener: (_, f) => listeners.delete(f) },
    setTimeout: f => { timers.set(++timerID, f); return timerID; },
    clearTimeout: id => timers.delete(id),
  };
  vm.runInNewContext(result.outputFiles[0].text, context);
  return { api: context.module.exports, workers, timers, listeners };
}
for (const cause of ['error', 'messageerror', 'timeout', 'pagehide', 'postMessage']) {
  const { api, workers, timers, listeners } = harness();
  await api.browserRequest({ operation: 'List' }, true);
  const old = workers[0];
  old.hold = true;
  const a = api.browserRequest({ operation: 'List' }, false);
  const b = api.browserRequest({ operation: 'List' }, true);
  const settled = Promise.allSettled([a, b]);
  const lateTimer = [...timers.values()][0];
  const latePageHide = [...listeners][0];
  const lateError = old.onerror;
  const lateMessage = old.onmessage;
  if (cause === 'error') old.onerror();
  if (cause === 'messageerror') old.onmessageerror();
  if (cause === 'timeout') lateTimer();
  if (cause === 'pagehide') latePageHide();
  if (cause === 'postMessage') {
    old.throwSend = true;
    await assert.rejects(api.browserRequest({ operation: 'List' }), /Reload to reopen saved browser connections/);
  }
  for (const r of await settled) {
    assert.equal(r.status, 'rejected');
    assert.match(r.reason.message, /Reload to reopen saved browser connections/);
  }
  assert.equal(old.terminated, true);
  assert.equal(timers.size, 0);
  assert.equal(listeners.size, 0);
  assert.ok(api.browserFailureReason());
  assert.throws(() => api.browserRequest({ operation: 'List' }), /Reload/);
  // Two simultaneous explicit resets must share ONE replacement worker.
  await Promise.all([api.eraseBrowserLab(false), api.eraseBrowserLab(true)]);
  assert.equal(workers.length, 2);
  assert.equal(api.browserFailureReason(), null);
  assert.equal(listeners.size, 1);
  assert.deepEqual(workers[1].messages.map(x => x.production), [false, true]);
  // Late events from the dead worker cannot destroy the recovered session.
  lateError(); lateTimer(); latePageHide();
  lateMessage({ data: { id: 1, error: 'late response' } });
  await api.browserRequest({ operation: 'Offer' }, true);
  assert.equal(workers[1].terminated, false);
  assert.equal(timers.size, 0);
  // Healthy reset never terminates/replaces the shared worker.
  await api.eraseBrowserLab(false);
  assert.equal(workers.length, 2);
  assert.equal(workers[1].terminated, false);
  console.log(`PASS: ${cause}, pending rejection, explicit recovery, concurrent reset, stale events.`);
}
// Recovery itself may fail: it must stay visibly failed, and be retryable.
{
  const { api, workers } = harness();
  await api.browserRequest({ operation: 'List' });
  workers[0].onerror();
  const resetting = api.eraseBrowserLab();
  workers[1].onerror();
  await assert.rejects(resetting, /Reload to reopen saved browser connections/);
  assert.ok(api.browserFailureReason());
  await api.eraseBrowserLab();
  assert.equal(workers.length, 3);
  assert.equal(api.browserFailureReason(), null);
}
console.log('PASS: failed recovery remains explicit and can be retried. No iPhone/device claims.');