import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react'), { act, create } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-delivery-ui-'));
const calls = []; globalThis.__deliveryTestCalls = calls;
let tree;
try {
  const mocks = {
    'react-native': "export const View='View',AppState={},StyleSheet={create:x=>x};",
    '@expo/vector-icons': "export const Feather='Icon';",
    '@/components/ui': "export const AppText='Text',Notice='Notice',layout={row:{}};",
    '@/components/pairing/kit': "export const Chip='Chip',OpStatus='Op';",
    '@/hooks/useColors': "export const useColors=()=>({});",
    '@/lib/transport/service': `export const transportService={retry:async id=>globalThis.__deliveryTestCalls.push(['retry',id]),send:async(...args)=>globalThis.__deliveryTestCalls.push(['send',...args])};`,
  };
  const outfile = path.join(dir, 'view.cjs');
  await build({ entryPoints: ['artifacts/cryptlink/components/PushTransportPanel.tsx'], bundle: true, platform: 'node', format: 'cjs', outfile,
    plugins: [{ name: 'platform', setup(b) {
      b.onResolve({ filter: /.*/ }, a => {
        if (a.path === 'react' || a.path.startsWith('react/')) return { path: require.resolve(a.path), external: true };
        if (a.path in mocks) return { path: a.path, namespace: 'mock' };
      });
      b.onLoad({ filter: /.*/, namespace: 'mock' }, a => ({ contents: mocks[a.path] }));
    } }] });
  const { PushMessageAction } = require(outfile);
  const props = { contactId: 'contact', messageId: 'message', statusOnly: true, t: (de, en) => en,
    push: { running: true, reload() {}, view: { enabled: true, routeReady: true, readiness: 'ready', deliveries: {} } } };
  const render = async delivery => {
    props.push.view.deliveries = delivery ? { message: { attempts: 1, ...delivery } } : {};
    await act(async () => { if (tree) tree.update(React.createElement(PushMessageAction, props));
      else tree = create(React.createElement(PushMessageAction, props)); });
  };
  const labels = () => tree.root.findAllByType('Text').map(x => x.props.children).join(' ');
  await render(); assert.equal(tree.toJSON(), null);
  await render({ state: 'queued' }); assert.match(labels(), /Waiting for connection/);
  await render({ state: 'sending', progress: 40 }); assert.match(labels(), /40 %/);
  await render({ state: 'sending', progress: 100 }); assert.match(labels(), /Waiting for receipt/);
  assert.doesNotMatch(labels(), /received on recipient|Transferred/);
  await render({ state: 'retry' }); assert.match(labels(), /Not confirmed/);
  await act(async () => tree.root.findByType('Chip').props.onPress());
  // Event handlers are intentionally void; let their async work finish.
  await act(async () => { await new Promise(setImmediate); });
  assert.deepEqual(calls, [['retry', 'contact']], 'retry wakes existing queue; does not encrypt/send a new message');
  await render({ state: 'stored' }); assert.equal(tree.toJSON(), null, 'stored label remains owned by conversation receipt row');
  const source = await readFile('artifacts/cryptlink/components/RatchetScreen.tsx', 'utf8');
  assert.match(source, /<\/MessageTransferActions>}\s*\{outgoing && !pushDelivered && pushOn && <PushMessageAction statusOnly/);
  const display = await build({ entryPoints: ['artifacts/cryptlink/lib/attachment-display.ts'], bundle: true, write: false, platform: 'node', format: 'esm' });
  const { attachmentSummary } = await import('data:text/javascript;base64,' + Buffer.from(display.outputFiles[0].text).toString('base64'));
  assert.equal(attachmentSummary('report.pdf', 2048), 'PDF · 2.0 KiB');
  assert.equal(attachmentSummary('empty', 0), '0 B');
  assert.equal(attachmentSummary('unsafe.<script>', 10), '10 B');
  console.log('PASS: visible queued/progress/receipt-wait/retry states, no false delivery, existing-queue retry, safe attachment summaries.');
} finally {
  if (tree) await act(async () => tree.unmount());
  delete globalThis.__deliveryTestCalls;
  await rm(dir, { recursive: true, force: true });
}
