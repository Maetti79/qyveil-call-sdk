// Executes the real lib/theme-store.ts with mocked AsyncStorage / native boundaries.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const mocks = {
  '@react-native-async-storage/async-storage': 'export default globalThis.__storage;',
  'react-native': 'export const Platform = { get OS() { return globalThis.__os; } };',
  'expo': 'export const requireOptionalNativeModule = () => globalThis.__native;',
};
const out = await build({
  entryPoints: [root + 'lib/theme-store.ts'], bundle: true, write: false, format: 'esm', platform: 'node',
  plugins: [{ name: 'mocks', setup(b) {
    b.onResolve({ filter: /^@\// }, a => ({ path: root + a.path.slice(2) + '.ts' }));
    b.onResolve({ filter: /^(@react-native-async-storage\/async-storage|react-native|expo)$/ }, a => ({ path: a.path, namespace: 'mock' }));
    b.onLoad({ filter: /.*/, namespace: 'mock' }, a => ({ contents: mocks[a.path], loader: 'js' }));
  } }],
});
const code = 'data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64');
let n = 0;
async function fresh({ saved = null, getFails = false, os = 'ios', native = null } = {}) {
  const data = new Map(saved ? [['qyveil.theme.v1', saved]] : []);
  const writes = []; let failNext = false; let gate = null;
  globalThis.__os = os; globalThis.__native = native;
  globalThis.__storage = {
    getItem: async k => { if (getFails) throw new Error('read'); return data.get(k) ?? null; },
    setItem: async (k, v) => { if (gate) await gate; if (failNext) { failNext = false; throw new Error('write'); } writes.push(v); data.set(k, v); },
  };
  const m = await import(code + '#' + (n++));
  return { m, data, writes, failOnce: () => { failNext = true; }, hold: p => { gate = p; } };
}

{ // default Navy before and after empty load
  const { m } = await fresh();
  assert.equal(m.getTheme(), 'navy'); assert.equal(m.isThemeLoaded(), false);
  await m.loadTheme(); assert.equal(m.getTheme(), 'navy'); assert.equal(m.isThemeLoaded(), true);
}
{ // saved Sand loads, listener fires, native receives it
  const calls = [];
  const { m } = await fresh({ saved: 'sand', native: { setStyleTheme: x => calls.push(x) } });
  let hits = 0; m.subscribeTheme(() => hits++);
  await m.loadTheme();
  assert.equal(m.getTheme(), 'sand'); assert.equal(hits, 1); assert.deepEqual(calls, ['sand']);
}
{ // invalid stored value ignored
  const { m } = await fresh({ saved: 'neon' }); await m.loadTheme(); assert.equal(m.getTheme(), 'navy');
}
{ // failed load falls back to Navy and still resolves
  const { m } = await fresh({ getFails: true }); await m.loadTheme();
  assert.equal(m.getTheme(), 'navy'); assert.equal(m.isThemeLoaded(), true);
}
{ // listener updates + unsubscribe
  const { m } = await fresh(); await m.loadTheme();
  const seen = []; const off = m.subscribeTheme(() => seen.push(m.getTheme()));
  await m.setTheme('sand'); off(); await m.setTheme('navy');
  assert.deepEqual(seen, ['sand']); assert.equal(m.getTheme(), 'navy');
}
{ // rapid toggles serialized in call order; last write wins
  const { m, writes, data, hold } = await fresh(); await m.loadTheme();
  let release; hold(new Promise(r => { release = r; }));
  const ps = [m.setTheme('sand'), m.setTheme('navy'), m.setTheme('sand')];
  assert.equal(m.getTheme(), 'navy', 'no switch before write succeeds');
  release(); await Promise.all(ps);
  assert.deepEqual(writes, ['sand', 'navy', 'sand']); assert.equal(data.get('qyveil.theme.v1'), 'sand'); assert.equal(m.getTheme(), 'sand');
}
{ // failed save keeps previous theme, rejects, and queue continues
  const { m, failOnce } = await fresh({ saved: 'sand' }); await m.loadTheme();
  let hits = 0; m.subscribeTheme(() => hits++);
  failOnce();
  await assert.rejects(m.setTheme('navy'));
  assert.equal(m.getTheme(), 'sand'); assert.equal(hits, 0);
  await m.setTheme('navy'); assert.equal(m.getTheme(), 'navy');
}
{ // old native build without setStyleTheme, throwing native, and non-iOS: no crash
  for (const native of [{}, { setStyleTheme: () => { throw new Error('old'); } }]) {
    const { m } = await fresh({ saved: 'sand', native }); await m.loadTheme(); await m.setTheme('navy');
    assert.equal(m.getTheme(), 'navy');
  }
  const calls = [];
  const { m } = await fresh({ os: 'web', native: { setStyleTheme: x => calls.push(x) } });
  await m.loadTheme(); await m.setTheme('sand'); assert.deepEqual(calls, []);
}
{ // A system icon failure is visible but must never block app access or undo the saved theme.
  let fail = true;
  const { m } = await fresh({ native: {
    setStyleTheme: () => {},
    syncAppIcon: () => fail ? Promise.reject(new Error('system rejection')) : Promise.resolve(true),
  } });
  await m.loadTheme();
  assert.equal(m.getThemeIconError(), true);
  assert.equal(m.isThemeLoaded(), true);
  await m.setTheme('sand');
  assert.equal(m.getTheme(), 'sand');
  assert.equal(m.getThemeIconError(), true);
  fail = false;
  await m.setTheme('navy');
  assert.equal(m.getThemeIconError(), false);
}
{ // Never wait for UIKit to finish before making the app/theme available.
  const requests = [];
  const { m } = await fresh({ native: {
    syncAppIcon: () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
  } });
  await m.loadTheme();
  await m.setTheme('sand');
  assert.equal(m.getTheme(), 'sand');
  requests[1].resolve(true);
  await Promise.resolve();
  requests[0].reject(new Error('stale result'));
  await Promise.resolve();
  assert.equal(m.getThemeIconError(), false, 'stale icon failure cannot override newer success');
}
console.log('theme store tests ok');
