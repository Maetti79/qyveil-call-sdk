import assert from 'node:assert/strict';
import { build } from 'esbuild';
import React from 'react';
import { act, create } from 'react-test-renderer';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const fixture = globalThis.__webPullSetup = { enabled: true, unlocked: true, state: 'active', events: {}, calls: [], releases: 0 };
const f = 'globalThis.__webPullSetup';
const stubs = {
  'react-native': `export const AppState={get currentState(){return ${f}.state},addEventListener:(n,fn)=>{${f}.events[n]=fn;return{remove(){delete ${f}.events[n]}}}};`,
  '@/providers/AppLockProvider': `export const useAppLock=()=>({unlocked:${f}.unlocked});`,
  '@/providers/VaultProvider': `export const useVault=()=>({settings:{transfers:{pull:${f}.enabled}}});`,
  '@/lib/transport/default-origin': 'export const defaultTransportOrigin=()=>"https://example.invalid";',
  '@/lib/transport/credentials': 'export const transportAvailable=true;',
  '@/lib/transport/service': `export const transportService={
    notePull:on=>${f}.calls.push(['consent',on]),
    prepareAutomatic:async(o,live)=>{if(live())${f}.calls.push(['prepare',o])},
    synchronizeAutomatic:async live=>{if(live())${f}.calls.push(['sync'])},
    start:()=>{${f}.calls.push(['start']);return()=>{${f}.releases++}}};`,
};
const bundle = await build({ entryPoints: ['components/AutomaticPullSetup.tsx'], bundle: true, write: false,
  platform: 'node', format: 'esm', plugins: [{ name: 'fixtures', setup(b) {
    b.onResolve({ filter: /^react$/ }, () => ({ path: pathToFileURL(require.resolve('react')).href, external: true }));
    b.onResolve({ filter: /.*/ }, a => a.path in stubs ? { path: a.path, namespace: 'fixture' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ contents: stubs[a.path], loader: 'js' }));
  }}] });
const { AutomaticPullSetup } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
let tree;
try {
  await act(async () => { tree = create(React.createElement(AutomaticPullSetup)); });
  assert.ok(fixture.calls.some(c => c[0] === 'prepare'), 'browser prepares verified routes without APNs');
  assert.equal(fixture.calls.filter(c => c[0] === 'start').length, 1);
  await act(async () => { fixture.state = 'background'; fixture.events.change('background'); });
  assert.equal(fixture.releases, 1, 'hidden page releases foreground worker');
  await act(async () => { fixture.state = 'active'; fixture.events.change('active'); });
  assert.equal(fixture.calls.filter(c => c[0] === 'start').length, 2, 'visible page resumes');
  await act(async () => { fixture.enabled = false; tree.update(React.createElement(AutomaticPullSetup)); });
  assert.equal(fixture.releases, 2, 'toggle off stops automatic worker');
  assert.deepEqual(fixture.calls.at(-1), ['consent', false]);
  await act(async () => { fixture.enabled = true; fixture.unlocked = false; tree.update(React.createElement(AutomaticPullSetup)); });
  assert.equal(fixture.calls.filter(c => c[0] === 'start').length, 2, 'locked app cannot start Pull');
  console.log('PASS: actual Pull setup component: browser routes without APNs, global worker, pause/resume, opt-out and PIN lock.');
} finally { if (tree) await act(async () => tree.unmount()); delete globalThis.__webPullSetup; }
