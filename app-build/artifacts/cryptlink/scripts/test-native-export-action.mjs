import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { act, create } from 'react-test-renderer';

// Actual export confirmation component, mocked iOS Alert. No system share sheet.
const require = createRequire(import.meta.url);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const state = { alert: null };
globalThis.__nativeExportTest = state;
const dir = await mkdtemp(join(tmpdir(), 'qyveil-native-export-'));
let tree;
try {
  const stubs = {
    'react-native': `export const Platform={OS:'ios'},Pressable='Pressable',Alert={
      alert:(title,message,buttons,options)=>{globalThis.__nativeExportTest.alert={title,message,buttons,options}}
    };`,
    '@expo/vector-icons': `export const Feather='Icon';`,
    './ui': `export const AppText='Text',Notice='Notice';`,
    '@/hooks/useColors': `export const useColors=()=>({primary:'fixture'});`,
  };
  const outfile = join(dir, 'action.cjs');
  await build({
    entryPoints: [new URL('../components/FileExportAction.tsx', import.meta.url).pathname],
    bundle: true, platform: 'node', format: 'cjs', outfile,
    plugins: [{ name: 'native-fixtures', setup(b) {
      b.onResolve({ filter: /.*/ }, a => {
        if (a.path === 'react' || a.path.startsWith('react/')) return { path: require.resolve(a.path), external: true };
        if (a.path in stubs) return { path: a.path, namespace: 'fixture' };
      });
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ contents: stubs[a.path], loader: 'js' }));
    } }],
  });
  const { FileExportAction } = require(outfile);
  for (const english of [false, true]) {
    let exports = 0, allowed = true;
    await act(async () => {
      tree = create(React.createElement(FileExportAction, { english, onExport: async () => {
        if (!allowed) throw new Error('Attachment no longer visible');
        exports++;
      } }));
    });
    const button = () => tree.root.findByType('Pressable');
    async function open() {
      let stopped = false;
      await act(async () => button().props.onPress({ stopPropagation() { stopped = true; } }));
      assert.equal(stopped, true, 'menu press must not toggle reader');
      assert.equal(button().props.disabled, true, 'confirmation prevents repeat presses');
      assert.equal(exports, 0, 'opening confirmation does not export');
      assert.match(state.alert.message, english ? /decrypted copy.*cannot delete.*one-time/ : /entschlüsselte Kopie.*nicht löschen.*Einmal/);
    }
    await open();
    await act(async () => state.alert.buttons[0].onPress());
    assert.equal(exports, 0, 'Cancel does not export');
    assert.equal(button().props.disabled, false);
    await open();
    await act(async () => state.alert.options.onDismiss());
    assert.equal(exports, 0, 'dismissing confirmation does not export');
    await open();
    // Native reader may have expired while the confirmation was open.
    allowed = false;
    await act(async () => state.alert.buttons[1].onPress());
    assert.equal(exports, 0);
    assert.equal(tree.root.findAllByType('Notice').length, 1, 'stale native export rejection is shown');
    assert.equal(button().props.disabled, false, 'rejection does not wedge button');
    allowed = true;
    await open();
    await act(async () => state.alert.buttons[1].onPress());
    assert.equal(exports, 1, 'only explicit confirmation calls export');
    assert.equal(tree.root.findAllByType('Notice').length, 0);
    await act(async () => tree.unmount()); tree = null;
  }
  console.log('PASS: native export confirmation DE/EN, Cancel/dismiss, explicit consent and stale-action error. Mock iOS Alert, NOT Files/device evidence.');
} finally {
  if (tree) await act(async () => tree.unmount());
  delete globalThis.__nativeExportTest;
  await rm(dir, { recursive: true, force: true });
}
