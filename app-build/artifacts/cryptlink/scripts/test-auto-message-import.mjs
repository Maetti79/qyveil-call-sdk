// Real scheduling hook; mocked lifecycle/clock. Existing engine retains validation/Read.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react');
const { create, act } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const temp = await mkdtemp(path.join(tmpdir(), 'qyveil-auto-import-'));
const H = { React, focused: true, state: 'active', listeners: new Set() };
globalThis.__autoImportTest = H;
const timers = new Set(), calls = [];
const originalSet = globalThis.setTimeout, originalClear = globalThis.clearTimeout;
globalThis.setTimeout = (fn, ms) => { assert.equal(ms, 350); timers.add(fn); return fn; };
globalThis.clearTimeout = fn => timers.delete(fn);
let tree;
try {
  const output = path.join(temp, 'hook.cjs');
  await build({
    entryPoints: [new URL('../hooks/useAutomaticMessageImport.ts', import.meta.url).pathname],
    outfile: output, bundle: true, platform: 'node', format: 'cjs',
    plugins: [{ name: 'lifecycle', setup(b) {
      b.onResolve({ filter: /^react$/ }, () => ({ path: require.resolve('react'), external: true }));
      b.onResolve({ filter: /^(react-native|expo-router)$/ }, a => ({ path: a.path, namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, a => ({
        contents: 'const h=globalThis.__autoImportTest;' + (a.path === 'react-native'
          ? `export const AppState={get currentState(){return h.state},addEventListener:(e,fn)=>{h.listeners.add(fn);return{remove:()=>h.listeners.delete(fn)}}};`
          : `export const useFocusEffect=fn=>h.React.useEffect(()=>h.focused?fn():undefined,[fn,h.focused]);`),
      }));
    }}],
  });
  const { useAutomaticMessageImport } = require(output);
  let value = '', scope = 'peer-A', enabled = true, busy = false, refused = false;
  function Owner() {
    useAutomaticMessageImport({ value, scope, enabled, busy,
      onImport: v => { if (refused) return false; calls.push([scope, v]); } });
    return null;
  }
  const render = async () => act(async () => {
    const el = React.createElement(Owner);
    if (tree) tree.update(el); else tree = create(el);
  });
  const flush = async () => act(async () => { const pending = [...timers]; timers.clear(); pending.forEach(fn => fn()); });
  const emit = async state => act(async () => { H.state = state; for (const fn of [...H.listeners]) fn(state); });
  await render(); assert.equal(timers.size, 0);
  value = 'partial'; await render(); const stale = [...timers][0];
  value = 'complete'; await render(); assert.equal(timers.size, 1);
  await flush(); assert.deepEqual(calls, [['peer-A', 'complete']]);
  busy = true; await render(); busy = false; await render(); await flush();
  assert.equal(calls.length, 1, 'busy/list updates must not cause an import loop');
  value = ''; await render(); value = 'complete'; await render(); await flush();
  assert.equal(calls.length, 2, 'clearing and pasting again is a new explicit input');
  value = 'next'; enabled = false; await render(); await flush();
  assert.equal(calls.length, 2, 'locked/unconfirmed/disabled state cannot import');
  enabled = true; busy = true; await render(); assert.equal(timers.size, 0);
  busy = false; await render(); await emit('inactive'); await flush();
  assert.equal(calls.length, 2);
  await emit('active'); await emit('background'); await flush(); assert.equal(calls.length, 2);
  await emit('active'); await flush(); assert.equal(calls.length, 3);
  value = 'blur-pending'; await render(); const late = [...timers][0];
  H.focused = false; await render(); await act(async () => late()); assert.equal(calls.length, 3);
  H.focused = true; await render(); scope = 'peer-B'; await render(); await flush();
  assert.deepEqual(calls.at(-1), ['peer-B', 'blur-pending']);
  value = 'busy-race'; refused = true; await render(); await flush();
  const count = calls.length;
  busy = true; await render(); refused = false; busy = false; await render(); await flush();
  assert.equal(calls.length, count + 1, 'refused dispatch must not consume the input');
  value = 'unmount'; await render(); const unmounted = [...timers][0];
  await act(async () => tree.unmount()); tree = null;
  await act(async () => unmounted()); assert.equal(calls.length, count + 1);
  assert.equal(H.listeners.size, 0); assert.equal(timers.size, 0);
  const source = await readFile(new URL('../components/RatchetScreen.tsx', import.meta.url), 'utf8');
  const importer = source.slice(source.indexOf('const openMsg ='), source.indexOf('const doRemove ='));
  assert.match(importer, /readLink\(value, production, t\)/);
  assert.match(importer, /info\.kind !== 'message'/);
  assert.match(importer, /peers\.find\(x => x\.id === info\.connection && x\.confirmed\)/);
  assert.match(importer, /if \(!target\) throw/);
  assert.match(importer, /if \(target\.id !== p\.id\) choose\(target\)/);
  assert.match(importer, /operation: 'Import'/);
  assert.doesNotMatch(importer, /operation: ['"]Read|beginRead|decrypt\s*\(/);
  assert.match(importer, /current === value \? '' : current/);
  assert.doesNotMatch(source, /testID="pair-import"/);
  assert.match(source, /ops\.import\?\.state === 'error'.*pair-import-retry/);
  assert.match(source, /appLock\.unlocked && step === 'chat' && mode === 'receive' && !!peer\?\.confirmed/);
  console.log('PASS: automatic import debounce, no busy/retry loops, input/scope changes, lock/focus/background/unmount guards, dispatch refusal and retained schema/contact/explicit-Read boundaries. Not a device test.');
} finally {
  if (tree) await act(async () => tree.unmount());
  globalThis.setTimeout = originalSet; globalThis.clearTimeout = originalClear;
  delete globalThis.__autoImportTest;
  await rm(temp, { recursive: true, force: true });
}
