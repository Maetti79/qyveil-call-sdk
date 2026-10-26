import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import React from 'react';
import { create, act } from 'react-test-renderer';
const require = createRequire(import.meta.url);
const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-photo-menu-'));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let tree;
try {
  const stubs = {
    'react-native': `export const AppState={currentState:'active',addEventListener:()=>({remove(){}})},Platform={OS:'ios'},Modal='Modal',Pressable='Pressable',View='View';`,
    '@expo/vector-icons': `export const Feather='Icon';`,
    'expo-location': `export const requestForegroundPermissionsAsync=async()=>({status:'denied'}),getCurrentPositionAsync=async()=>{throw Error('unused')},Accuracy={Balanced:3};`,
    './ui': `export const Action='Action',AppText='Text',Notice='Notice';`,
    '@/hooks/useColors': `export const useColors=()=>({});`,
  };
  const outfile = path.join(dir, 'menu.cjs');
  await build({ entryPoints: ['artifacts/cryptlink/components/LocationAttachment.tsx'], outfile, bundle: true,
    platform: 'node', format: 'cjs',
    plugins: [{ name: 'fixtures', setup(b) {
      b.onResolve({ filter: /.*/ }, a => {
        if (a.path === 'react' || a.path.startsWith('react/')) return { path: require.resolve(a.path), external: true };
        if (a.path in stubs) return { path: a.path, namespace: 'fixture' };
      });
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ contents: stubs[a.path], loader: 'js' }));
    } }] });
  const { LocationAttachment } = require(outfile);
  const calls = [];
  await act(async () => { tree = create(React.createElement(LocationAttachment,
    { disabled: false, text: '', onChange() {}, english: true, onImage: source => calls.push(source) })); });
  const button = id => tree.root.findByProps({ testID: id });
  for (const [id, source] of [['image', 'library'], ['camera', 'camera']]) {
    await act(async () => button('message-attachment').props.onPress());
    const before = calls.length;
    await act(async () => button(`message-attach-${id}`).props.onPress());
    assert.equal(calls.length, before, 'iOS waits for modal dismissal');
    await act(async () => tree.root.findByType('Modal').props.onDismiss());
    assert.equal(calls.at(-1), source);
    await act(async () => tree.root.findByType('Modal').props.onDismiss());
    assert.equal(calls.length, before + 1, 'no duplicate launch');
  }
  console.log('PASS: photo and camera actions wait for iOS dismissal; each launches once. Mock UI, not device proof.');
} finally { if (tree) await act(async () => tree.unmount()); await rm(dir, { recursive: true, force: true }); }
