// Real hook, mocked screen-wake and navigation APIs. Not physical iPhone evidence.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react');
const { create, act } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const temp = await mkdtemp(path.join(tmpdir(), 'qyveil-pairing-awake-'));
const H = {
  React, state: 'active', focused: true, available: true, fail: false, defer: false,
  listeners: new Set(), active: new Set(), acquired: [], released: [], pending: [],
};
globalThis.__pairingAwakeTest = H;
let tree;
try {
  const output = path.join(temp, 'hook.cjs');
  await build({
    entryPoints: [new URL('../hooks/usePairingAwake.ts', import.meta.url).pathname],
    outfile: output, bundle: true, platform: 'node', format: 'cjs',
    plugins: [{ name: 'device-boundaries', setup(b) {
      b.onResolve({ filter: /^react$/ }, () => ({ path: require.resolve('react'), external: true }));
      b.onResolve({ filter: /^(react-native|expo-router|expo-keep-awake)$/ },
        a => ({ path: a.path, namespace: 'mock' }));
      b.onLoad({ filter: /.*/, namespace: 'mock' }, a => ({
        contents: `const h=globalThis.__pairingAwakeTest;` + ({
          'react-native': `export const AppState={
            get currentState(){return h.state},
            addEventListener:(event,fn)=>{h.listeners.add(fn);return{remove:()=>h.listeners.delete(fn)}}
          };`,
          'expo-router': `export const useFocusEffect=fn=>h.React.useEffect(
            ()=>h.focused ? fn() : undefined,[fn,h.focused]);`,
          'expo-keep-awake': `
            export const isAvailableAsync=async()=>h.available;
            export const activateKeepAwakeAsync=async tag=>{
              if(h.fail) throw Error('unavailable');
              h.acquired.push(tag);
              if(h.defer) await new Promise(resolve=>h.pending.push(resolve));
              h.active.add(tag);
            };
            export const deactivateKeepAwake=async tag=>{
              h.released.push(tag);h.active.delete(tag);
            };`,
        })[a.path],
      }));
    }}],
  });
  const { usePairingAwake } = require(output);
  function Owner({ enabled }) {
    return React.createElement('status', { unavailable: usePairingAwake(enabled) });
  }
  const render = async (enabled = true, count = 1) => {
    await act(async () => {
      const children = Array.from({ length: count }, (_, key) => React.createElement(Owner, { key, enabled }));
      const element = React.createElement(React.Fragment, null, ...children);
      if (tree) tree.update(element); else tree = create(element);
    });
  };
  const emit = async state => {
    await act(async () => { H.state = state; for (const fn of [...H.listeners]) fn(state); });
  };
  const unmount = async () => {
    if (tree) { await act(async () => tree.unmount()); tree = null; }
    assert.equal(H.listeners.size, 0);
  };

  await render(false);
  assert.equal(H.active.size, 0, 'ordinary screens must not prevent sleep');
  await render();
  assert.equal(H.active.size, 1);
  await emit('inactive');
  assert.equal(H.active.size, 0, 'inactive must release without any PIN bypass');
  await emit('active');
  assert.equal(H.active.size, 1);
  await emit('background');
  assert.equal(H.active.size, 0);
  await emit('active');
  await render(false);
  assert.equal(H.active.size, 0, 'finishing/cancelling pairing restores sleep');
  await render(true, 2);
  assert.equal(H.active.size, 2, 'QR display and scanner must own independent tags');
  await render(true, 1);
  assert.equal(H.active.size, 1, 'removing scanner must not release QR display');
  H.focused = false; await render();
  assert.equal(H.active.size, 0, 'route blur releases even if still mounted');
  H.focused = true; await render();
  assert.equal(H.active.size, 1);
  await unmount();
  assert.equal(H.active.size, 0);

  H.available = false; await render();
  assert.equal(tree.root.findByType('status').props.unavailable, true);
  assert.equal(H.active.size, 0);
  await unmount();
  H.available = true; H.fail = true; await render();
  assert.equal(tree.root.findByType('status').props.unavailable, true, 'show activation failure');
  await unmount(); H.fail = false;

  H.defer = true; await render();
  assert.equal(H.pending.length, 1);
  await emit('background');
  H.defer = false; await emit('active');
  assert.equal(H.active.size, 1);
  const currentTag = [...H.active][0];
  await act(async () => H.pending.shift()());
  assert.deepEqual([...H.active], [currentTag], 'late old activation releases only its own tag');
  await unmount();
  H.defer = true; await render();
  await unmount();
  await act(async () => H.pending.shift()());
  assert.equal(H.active.size, 0, 'late activation after unmount must be released');
  assert.equal(new Set(H.acquired).size, H.acquired.length, 'every acquisition uses a unique tag');
  console.log('PASS: pairing wake ownership, cancel/finish, blur, inactive/background, concurrent QR/scanner, unsupported/error reporting and late activation cleanup.');
  console.log('Mocked platform evidence only; physical iPhone screen-sleep behavior still needs confirmation.');
} finally {
  if (tree) await act(async () => tree.unmount());
  delete globalThis.__pairingAwakeTest;
  await rm(temp, { recursive: true, force: true });
}
