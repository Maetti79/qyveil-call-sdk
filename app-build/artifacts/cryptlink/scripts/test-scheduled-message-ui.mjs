import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const React = require('react'), { act, create } = require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
process.env.TZ = 'Europe/Berlin';
const root = new URL('../', import.meta.url);
const temp = await mkdtemp(path.join(tmpdir(), 'qyveil-schedule-ui-'));
const stubs = {
  'react-native': `export const AppState={addEventListener:()=>({remove(){}})},Modal='Modal',Pressable='Pressable',Switch='Switch',View='View',KeyboardAvoidingView='KeyboardAvoidingView',Platform={OS:'ios'};`,
  '@expo/vector-icons': `export const Feather='Icon';`,
  '@/components/LocalizedTextInput': `export const TextInput='TextInput';`,
  '@/components/KeyboardAwareScrollViewCompat': `export const KeyboardAwareScrollViewCompat='Scroll';`,
  '@/components/ui': `export const Action='Action',AppText='Text',Notice='Notice';export const layout={input:{},row:{}};`,
  '@/hooks/useColors': `export const useColors=()=>({background:'#000000',primary:'green',foreground:'white',mutedForeground:'grey',destructive:'red',card:'black',border:'grey',input:'grey'});`,
  '@/constants/colors': `export const tokens={icon:{sm:16}};`,
};
try {
  const output = path.join(temp, 'options.cjs');
  await build({ entryPoints: [new URL('components/MessageOptionsModal.tsx', root).pathname],
    outfile: output, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent',
    plugins: [{ name: 'ui-fixtures', setup(b) {
      b.onResolve({ filter: /^react(?:\/.*)?$/ }, args => ({ path: require.resolve(args.path), external: true }));
      b.onResolve({ filter: /.*/ }, args => args.path in stubs ? { path: args.path, namespace: 'fixture' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: stubs[args.path], loader: 'js' }));
    } }],
  });
  const { MessageOptionsModal } = require(output);
  let tree, value;
  const props = { visible: true, value: { oneTime: false, password: '' }, t: (de, en) => de,
    onApply: next => { value = next; }, onClose() {} };
  await act(() => { tree = create(React.createElement(MessageOptionsModal, props)); });
  assert.equal(tree.root.findAllByProps({ testID: 'option-schedule' }).length, 0, 'hidden without Push/P2P eligibility');
  await act(() => tree.update(React.createElement(MessageOptionsModal, { ...props, scheduleAvailable: true })));
  await act(() => tree.root.findByProps({ testID: 'option-schedule' }).props.onValueChange(true));
  const date = tree.root.findByProps({ testID: 'option-schedule-date' });
  const time = tree.root.findByProps({ testID: 'option-schedule-time' });
  const apply = () => tree.root.findAllByType('Action').find(node => node.props.label === 'Übernehmen');
  await act(() => date.props.onChangeText('2028-02-30'));
  await act(() => time.props.onChangeText('12:00'));
  assert.equal(apply().props.disabled, true, 'reject rolled-over dates');
  await act(() => date.props.onChangeText('2028-03-26'));
  await act(() => time.props.onChangeText('02:30'));
  assert.equal(apply().props.disabled, true, 'reject nonexistent DST local hour');
  await act(() => date.props.onChangeText('2028-05-12'));
  await act(() => time.props.onChangeText('14:35'));
  assert.equal(apply().props.disabled, false);
  await act(() => apply().props.onPress());
  assert.equal(value.sendAt, new Date(2028, 4, 12, 14, 35).getTime());
  assert.equal(value.oneTime, false);
  await act(() => tree.root.findByProps({ testID: 'option-schedule' }).props.onValueChange(false));
  await act(() => apply().props.onPress());
  assert.equal(value.sendAt, undefined);
  await act(() => tree.root.findByProps({ testID: 'option-password' }).props.onValueChange(true));
  const body = JSON.stringify(tree.toJSON());
  for (const removed of ['Nach dem Lesen gelöscht', '95 %', 'Zusätzlich zur Verschlüsselung', 'nicht wiederhergestellt', 'aktuellen Build', 'Short, common passwords'])
    assert.ok(!body.includes(removed), `removed hint: ${removed}`);
  assert.equal(apply().props.disabled, true, 'password-length enforcement remains');
  await act(() => tree.unmount());
  const page = await readFile(new URL('components/RatchetScreen.tsx', root), 'utf8');
  assert.ok(page.includes('scheduleAvailable={production && methods.push && pushOn && scheduled.ready && scheduledRemindersAvailable}'));
  assert.equal((page.match(/scheduled\.ready && \(!scheduled\.rows\[message\] \|\| scheduled\.rows\[message\]\.phase === 'released'\)/g) ?? []).length, 2, 'both action menu and inline transfer controls are gated');
  assert.ok(page.includes('pushOn && sendAt === undefined'), 'scheduled encryption does not trigger immediate Push');
  const bridge = await readFile(new URL('lib/ratchet-lab.ts', root), 'utf8');
  assert.ok(bridge.indexOf('assertResendAllowed') < bridge.lastIndexOf('const result = await engineRequest<T>(request, production)'));
} finally { await rm(temp, { recursive: true, force: true }); }
console.log('PASS: real options UI visibility, dates/DST/time validation, schedule toggle, removed hints, password checks and both transfer-action gates.');
