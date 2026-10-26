// Actual transfer component with platform boundaries mocked; no iOS modal claim.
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
const state = { fail: false, dismissed: false, requests: [], shared: [], copied: [], acknowledgments: 0, sharedEvents: 0 };
globalThis.__transferTest = state;
const root = new URL('../', import.meta.url).pathname;
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-transfer-actions-'));
let tree;
try {
  const stubs = {
    'react-native': `export const View='View',ScrollView='ScrollView',Modal='Modal'; export const Platform={OS:'web'};
      export const AppState={addEventListener:()=>({remove(){}})};
      export const Share={sharedAction:'sharedAction',share:async v=>{
        const s=globalThis.__transferTest;s.shared.push(v);
        return {action:s.dismissed?'dismissedAction':'sharedAction'};}};`,
    'expo-router': `export const useFocusEffect=()=>{};`,
    'expo-clipboard': `export const setStringAsync=async v=>globalThis.__transferTest.copied.push(v);`,
    '@/hooks/useColors': `export const useColors=()=>({background:'#000000',card:'#111111',border:'#222222'});`,
    '@/components/pairing/kit': `export const Chip='Chip',OpStatus='OpStatus',QrOnly='QrOnly';`,
    '@/components/ui': `export const AppText='AppText',layout={row:{}};`,
    '@/components/AudioTransfer': `export const AudioTransfer='AudioTransfer';`,
    '@/components/NearbyTransfer': `export const NearbyTransfer='NearbyTransfer';`,
    '@/lib/ratchet-lab': `export const labLink=p=>'cryptlink://'+p;
      export const labRequest=async r=>{const s=globalThis.__transferTest;s.requests.push(r);
        if(s.fail)throw Error('fixture');return {packet:'existing-ciphertext'};};`,
    '@/lib/image-attachments/store': `export const imageTransferPacket=async(c,m,p)=>p;`,
  };
  const outfile = path.join(dir, 'test.cjs');
  await build({
    entryPoints: [root + 'components/MessageTransferActions.tsx'], outfile,
    bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
    plugins: [{ name: 'test-boundaries', setup(b) {
      b.onResolve({ filter: /^react$/ }, () => ({ path: require.resolve('react'), external: true }));
      b.onResolve({ filter: /.*/ }, a => Object.hasOwn(stubs, a.path) ? { path: a.path, namespace: 'stub' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'stub' }, a => ({ contents: stubs[a.path], loader: 'js' }));
    } }],
  });
  const { MessageTransferActions } = require(outfile);
  const find = id => tree.root.findAll(n => typeof n.type === 'string' && n.props.testID === id)[0];
  async function mount(extra = {}) {
    if (tree) await act(async () => tree.unmount());
    await act(async () => { tree = create(React.createElement(MessageTransferActions, {
      contactId: 'contact', messageId: '123456abcdef', production: true,
      methods: { qr: true, audio: true, local: true }, disabled: false,
      onNearbyAcknowledged: () => { state.acknowledgments++; },
      onShared: () => { state.sharedEvents++; },
      t: (_de, en) => en, ...extra,
    })); });
  }
  const row = () => find('transfer-123456-actions');
  for (const method of ['share', 'copy', 'qr', 'audio', 'local']) {
    const before = state.sharedEvents;
    await mount();
    assert.notEqual(row().props.style?.display, 'none');
    await act(async () => find(`transfer-123456-${method}`).props.onPress());
    assert.equal(row().props.style.display, 'none', method);
    assert.equal(state.acknowledgments, 0, 'starting any method is not receipt evidence');
    assert.equal(state.sharedEvents - before, ['share', 'copy', 'qr'].includes(method) ? 1 : 0);
    if (method === 'audio') {
      await act(async () => tree.root.findByType('AudioTransfer').props.onPlaying());
      assert.equal(state.sharedEvents - before, 1, 'audio is shared only when playback starts');
    }
    if (['qr', 'audio', 'local'].includes(method)) {
      assert.equal(tree.root.findByType('Modal').props.visible, true);
      if (method === 'local') {
        await act(async () => tree.root.findByType('NearbyTransfer').props.onSent());
        assert.equal(state.acknowledgments, 1, 'only confirmed nearby completion emits receipt');
      } else await act(async () => find('transfer-123456-close').props.onPress());
      assert.equal(row().props.style.display, 'none', 'closing does not restore the row');
    }
  }
  assert.ok(state.requests.every(r => r.operation === 'Resend'), 'no extra encryption or Read');
  assert.deepEqual(state.shared, [{ message: 'cryptlink://existing-ciphertext' }]);
  assert.deepEqual(state.copied, ['cryptlink://existing-ciphertext']);
  await mount({ children: onStart => React.createElement('Push', { onStart }) });
  await act(async () => tree.root.findByType('Push').props.onStart());
  assert.equal(row().props.style.display, 'none', 'Push start hides row');
  await mount({ started: true });
  assert.equal(row().props.style.display, 'none', 'queued auto Push hides row without claiming delivery');
  await mount({ menu: true });
  await act(async () => find('transfer-123456-share').props.onPress());
  assert.notEqual(row().props.style?.display, 'none', 'menu methods remain available');
  state.dismissed = true;
  const beforeCancel = state.sharedEvents;
  await mount();
  await act(async () => find('transfer-123456-share').props.onPress());
  assert.equal(state.sharedEvents, beforeCancel, 'canceling Share does not mark shared');
  state.fail = true;
  await mount();
  await act(async () => find('transfer-123456-qr').props.onPress());
  assert.equal(row().props.style.display, 'none');
  assert.equal(tree.root.findByType('OpStatus').props.op.state, 'error');
  assert.equal(tree.root.findAllByType('Modal').length, 0);
  assert.equal(state.sharedEvents, beforeCancel, 'failed transfer does not mark shared');
  await mount({ image: true });
  for (const method of ['share', 'copy', 'qr', 'audio']) assert.equal(find(`transfer-123456-${method}`), undefined);
  assert.ok(find('transfer-123456-local'));
  console.log('PASS: all transfer starts hide the shortcut row; overlays survive, failures remain explicit, menu actions stay available, ciphertext is reused.');
} finally {
  if (tree) await act(async () => tree.unmount());
  delete globalThis.__transferTest;
  await rm(dir, { recursive: true, force: true });
}
