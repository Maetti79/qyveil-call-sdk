import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { searchableMessage, matchesMessageSearch, cleanMessageSearch, EMPTY_MESSAGE_SEARCH } from '../lib/message-search.ts';

const normal = { one_time: false, password_protected: false };
const payload = { kind: 'text', text: 'Treffpunkt am Café', one_time: false };
const entry = searchableMessage(normal, payload, 'text');
assert.ok(matchesMessageSearch(entry, { query: 'TREFF', kinds: [] }));
assert.ok(matchesMessageSearch(entry, { query: 'café', kinds: ['text', 'image'] }));
assert.ok(!matchesMessageSearch(entry, { query: 'treff', kinds: ['image'] }));
assert.ok(!matchesMessageSearch(undefined, { query: '', kinds: ['text'] }));
assert.ok(matchesMessageSearch(undefined, EMPTY_MESSAGE_SEARCH), 'unfiltered history retains unopened/protected messages');
for (const kind of ['image', 'voice', 'file']) {
  const file = searchableMessage(normal, payload, kind, 'Reise_Österreich.PDF');
  assert.ok(matchesMessageSearch(file, { query: 'ÖSTER', kinds: [kind] }));
  assert.ok(!matchesMessageSearch(file, { query: 'Treffpunkt', kinds: [] }), 'no attachment content search');
}
assert.ok(!matchesMessageSearch(searchableMessage(normal, payload, 'payment'), { query: 'Treffpunkt', kinds: [] }));
assert.ok(matchesMessageSearch(searchableMessage(normal, payload, 'payment'), { query: '', kinds: ['payment'] }));
const location = searchableMessage(normal, { ...payload, text: 'Standort: 52.520000,13.405000\nhttps://maps.apple.com/?ll=52.520000,13.405000' }, 'location');
assert.ok(matchesMessageSearch(location, { query: '52.520', kinds: ['location'] }));
assert.ok(matchesMessageSearch(location, { query: 'standort', kinds: [] }));
assert.ok(!matchesMessageSearch(location, { query: '', kinds: ['text'] }), 'locations have their own type filter');
for (const policy of [undefined, { ...normal, one_time: true }, { ...normal, password_protected: true }]) {
  for (const kind of ['text', 'image', 'voice', 'file', 'location', 'payment'])
    assert.equal(searchableMessage(policy, payload, kind, 'secret.pdf'), null, 'protected messages never enter search, even after opening');
}
assert.equal(searchableMessage(normal, { ...payload, one_time: true }, 'text'), null);
assert.equal(searchableMessage(normal, { ...payload, password_protected: true }, 'text'), null);
assert.equal(searchableMessage(normal, { ...payload, kind: 'key-update' }, 'text'), null);
assert.equal(searchableMessage(normal, { ...payload, text: 'QYVEIL_IMAGE_V1\n{}' }, 'text'), null);
assert.deepEqual(cleanMessageSearch({ query: ' test ', kinds: ['file', 'text', 'file'] }), { query: 'test', kinds: ['text', 'file'] });

// Real PQ-engine payloads: search itself does not Read, consume, or change unread state.
const root = new URL('../', import.meta.url);
const source = await readFile(new URL('public/ratchet-wasm/qyveil_lab.js', root), 'utf8');
const wasm = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
await wasm.default({ module_or_path: await readFile(new URL('public/ratchet-wasm/qyveil_lab_bg.wasm', root)) });
const a = new wasm.BrowserLab(true), b = new wasm.BrowserLab(true);
const request = (engine, value) => JSON.parse(engine.request(JSON.stringify(value)));
try {
  const offer = request(a, { operation: 'Offer', production: true });
  const answer = request(b, { operation: 'Join', bundle: offer.bundle });
  const accepted = request(a, { operation: 'Answer', id: offer.id, bundle: answer.bundle });
  for (const engine of [a, b]) request(engine, { operation: 'Confirm', id: offer.id, code: accepted.code });
  for (const [index, options] of [{}, { password: 'search test 123' }, { one_time: true }].entries()) {
    const sent = request(a, { operation: 'Send', id: offer.id, operation_id: String(index + 1).padStart(32, '0'),
      text: 'Reise am Samstag', created_at: Date.now(), reply_to: null, ...options });
    const imported = request(b, { operation: 'Import', packet: sent.packet });
    const policy = request(b, { operation: 'Inspect', id: offer.id, receipt: imported.receipt });
    const read = request(b, { operation: 'Read', id: offer.id, receipt: imported.receipt, ...(options.password ? { password: options.password } : {}) });
    const result = searchableMessage(policy, read, 'text');
    assert.equal(result !== null, index === 0, 'actual authenticated policy excludes successfully opened protected messages');
    if (result) {
      const aliases = { [imported.receipt]: result, [read.id]: result };
      const peer = request(b, { operation: 'List' }).connections.find(p => p.id === offer.id);
      assert.ok(peer.archives.includes(read.id), 'Read replaces the incoming receipt with the archive ID');
      assert.ok(matchesMessageSearch(aliases[read.id], { query: 'reise', kinds: ['text'] }), 'search survives receipt-to-archive refresh');
    }
    const snapshot = b.snapshot();
    matchesMessageSearch(result ?? undefined, { query: 'Reise', kinds: ['text'] });
    assert.deepEqual(b.snapshot(), snapshot, 'search cannot mutate the ratchet');
  }
} finally { a.free(); b.free(); }

// Exercise actual UI handlers, without native media/PIN imports.
const require = createRequire(import.meta.url);
const React = require('react'), { act, create } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const temp = await mkdtemp(path.join(tmpdir(), 'qyveil-search-'));
const stubs = {
  'react-native': `export const Modal='Modal',Pressable='Pressable',ScrollView='ScrollView',View='View';export const Platform={OS:'web'};`,
  '@expo/vector-icons': `export const Feather='Icon';`,
  'react-native-keyboard-controller': `export const KeyboardAvoidingView='KeyboardAvoidingView';`,
  'react-native-safe-area-context': `export const useSafeAreaInsets=()=>({top:0,bottom:0});`,
  '@/components/LocalizedTextInput': `export const TextInput='TextInput';`,
  '@/components/ui': `export const Action='Action',AppText='Text';export const layout={input:{},row:{}};`,
  '@/components/pairing/kit': `export const Details='Details';`,
  '@/hooks/useColors': `export const useColors=()=>({primary:'green',mutedForeground:'grey',foreground:'white',card:'black',border:'grey',input:'grey',secondary:'black'});`,
};
try {
  const output = path.join(temp, 'search.cjs');
  await build({ entryPoints: [new URL('components/MessageSearchControls.tsx', root).pathname], outfile: output,
    bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent',
    plugins: [{ name: 'fixtures', setup(build) {
      build.onResolve({ filter: /^react(?:\/.*)?$/ }, args => ({ path: require.resolve(args.path), external: true }));
      build.onResolve({ filter: /.*/ }, args => args.path in stubs ? { path: args.path, namespace: 'fixture' } : undefined);
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: stubs[args.path], loader: 'js' }));
    } }],
  });
  const { MessageSearchControls } = require(output);
  let tree, applied;
  const props = { mode: 'manage', value: EMPTY_MESSAGE_SEARCH, onApply: value => { applied = value; }, english: false };
  await act(() => { tree = create(React.createElement(MessageSearchControls, props)); });
  assert.ok(tree.root.findByProps({ testID: 'message-search-kind-location' }), 'location filter is offered in Manage');
  await act(() => tree.root.findByType('TextInput').props.onChangeText(' Reise '));
  await act(() => tree.root.findByProps({ testID: 'message-search-kind-image' }).props.onPress());
  await act(() => tree.root.findByProps({ testID: 'message-search-apply' }).props.onPress());
  assert.deepEqual(applied, { query: 'Reise', kinds: ['image'] });
  await act(() => tree.update(React.createElement(MessageSearchControls, { ...props, mode: 'pills', value: applied })));
  const active = applied;
  await act(() => tree.root.findByProps({ testID: 'message-search-pill-query' }).props.onPress());
  assert.equal(tree.root.findByType('Modal').props.visible, true, 'pill body opens editor');
  await act(() => tree.root.findByProps({ testID: 'message-search-modal-close' }).props.onPress());
  assert.equal(tree.root.findByType('Modal').props.visible, false);
  const removeQuery = tree.root.findByProps({ testID: 'message-search-remove-query' });
  assert.ok(removeQuery, 'query has separate accessible remove button');
  await act(() => removeQuery.props.onPress());
  assert.deepEqual(applied, { query: '', kinds: ['image'] });
  assert.equal(tree.root.findByType('Modal').props.visible, false, 'x does not open editor');
  await act(() => tree.root.findByProps({ testID: 'message-search-remove-image' }).props.onPress());
  assert.deepEqual(applied, { query: 'Reise', kinds: [] }, 'each type pill can be removed independently');
  await act(() => tree.update(React.createElement(MessageSearchControls, { ...props, mode: 'pills', value: active, disabled: true })));
  assert.equal(tree.root.findByType('Modal').props.visible, false);
  await act(() => tree.unmount());
} finally { await rm(temp, { recursive: true, force: true }); }
console.log('PASS search/filename/type logic, real PQ protected exclusions without ratchet mutation, UI editing, pills and independent removal.');
