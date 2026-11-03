import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const React = require('react');
const { act, create } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-tan-input-'));
let tree;
try {
  const fixtures = {
    'react-native': `export const View='View', ScrollView='ScrollView', KeyboardAvoidingView='KeyboardAvoidingView';
      export const Platform={OS:'ios',select:options=>options.ios};`,
    '@/components/ui': `export const Action='Action',AppText='Text',Card='Card',Notice='Notice';
      export const layout={input:{},row:{},page:{}};`,
    '@/components/LocalizedTextInput': `export const TextInput='TextInput';`,
    '@/hooks/useColors': `export const useColors=()=>({});`,
    '@/constants/colors': `export const tokens={space:{md:16}};`,
  };
  const outfile = path.join(dir, 'panel.cjs');
  await build({
    entryPoints: [fileURLToPath(new URL('../components/RemotePairingPanel.tsx', import.meta.url))],
    outfile, bundle: true, platform: 'node', format: 'cjs',
    plugins: [{ name: 'native-boundaries', setup(b) {
      b.onResolve({ filter: /.*/ }, a => {
        if (a.path === 'react' || a.path.startsWith('react/')) return { path: require.resolve(a.path), external: true };
        if (a.path in fixtures) return { path: a.path, namespace: 'fixture' };
      });
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ contents: fixtures[a.path], loader: 'js' }));
    } }],
  });
  const { RemotePairingPanel } = require(outfile);
  let submitted;
  const props = {
    t: (_de, en) => en, onStart() {}, onJoin() {}, onCancel() {},
    onVerify: value => { submitted = value; },
  };
  const state = {
    phase: 'verify', role: 'a', invitation: '', tan: '1234ABCD',
    remainingSeconds: 290, attemptsLeft: 3, busy: false, error: '', ownConfirmed: false,
  };
  const render = async () => act(() => {
    const element = React.createElement(RemotePairingPanel, { ...props, state: { ...state } });
    if (tree) tree.update(element); else tree = create(element);
  });
  const input = () => tree.root.findByProps({ testID: 'remote-pairing-tan-input' });
  const verify = () => tree.root.findByProps({ testID: 'remote-pairing-verify' });
  await render();
  const original = input();
  for (const busy of [true, false, true, false]) {
    state.busy = busy;
    state.remainingSeconds -= 2;
    await render();
    assert.equal(input(), original, 'Polling must not remount the input');
    assert.equal(input().props.editable, true, 'Polling must not disable the focused native input');
    await act(() => input().props.onChangeText('ab12 cd34'));
    assert.equal(input().props.value, 'AB12CD34', 'Polling must preserve the normalized draft');
  }
  await act(() => verify().props.onPress());
  assert.equal(submitted, 'AB12CD34');
  state.error = 'TAN does not match';
  state.attemptsLeft = 2;
  await render();
  assert.equal(input().props.value, 'AB12CD34', 'A mismatch must preserve the editable draft');
  assert.equal(input().props.editable, true);
  state.ownConfirmed = true;
  await render();
  assert.equal(input().props.editable, false, 'Successfully verified TAN is no longer editable');
  assert.equal(verify().props.disabled, true, 'Cannot resubmit a confirmed TAN');
  console.log('PASS: iOS TAN input stays mounted and editable through polling, preserves drafts, and locks after confirmation.');
} finally {
  if (tree) await act(() => tree.unmount());
  await rm(dir, { recursive: true, force: true });
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
}
