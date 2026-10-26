import { build } from 'esbuild';
import assert from 'node:assert/strict';

for (const platform of ['web', 'ios', 'android', 'windows']) {
  const browser = new Map();
  let available = true;
  let nativeFailure = false;
  const native = new Map();
  globalThis.__storageTest = { platform, browser, native, available: () => available, fails: () => nativeFailure };
  const mocks = {
    'react-native': `export const Platform={OS:globalThis.__storageTest.platform};`,
    '@react-native-async-storage/async-storage': `const m=globalThis.__storageTest.browser;export default {
      getItem:async k=>m.get(k)??null,setItem:async(k,v)=>{m.set(k,v)},removeItem:async k=>{m.delete(k)}};`,
    'expo-secure-store': `const t=globalThis.__storageTest;
      export const isAvailableAsync=async()=>t.available();
      function check(){if(t.fails())throw new Error('Native failure');}
      export const getItemAsync=async k=>{check();return t.native.get(k)??null};
      export const setItemAsync=async(k,v)=>{check();t.native.set(k,v)};
      export const deleteItemAsync=async k=>{check();t.native.delete(k)};`,
  };
  const result = await build({
    entryPoints: [new URL('../lib/key-storage.ts', import.meta.url).pathname],
    bundle: true, write: false, platform: 'node', format: 'esm',
    banner: { js: `// ${platform}` },
    plugins: [{ name: 'storage-test', setup(b) {
      b.onResolve({ filter: /.*/ }, a => mocks[a.path] ? { path: a.path, namespace: 'mock' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'mock' }, a => ({ contents: mocks[a.path], loader: 'js' }));
    } }],
  });
  const adapter = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
  if (platform === 'windows') {
    await assert.rejects(() => adapter.setItemAsync('key', 'test'));
    assert.equal(browser.size, 0); assert.equal(native.size, 0);
    continue;
  }
  await adapter.setItemAsync('key', 'test');
  assert.equal(await adapter.getItemAsync('key'), 'test');
  if (platform === 'web') {
    assert.equal(browser.get('cryptlink.web-test.keys.key'), 'test');
    assert.equal(native.size, 0);
  } else {
    assert.equal(browser.size, 0);
    available = false;
    for (const operation of [() => adapter.getItemAsync('key'), () => adapter.setItemAsync('key', 'overwrite'), () => adapter.deleteItemAsync('key')]) {
      await assert.rejects(operation);
    }
    available = true; nativeFailure = true;
    await assert.rejects(() => adapter.getItemAsync('key'), /Native failure/);
    await assert.rejects(() => adapter.setItemAsync('key', 'overwrite'), /Native failure/);
    await assert.rejects(() => adapter.deleteItemAsync('key'), /Native failure/);
    assert.equal(browser.size, 0);
    assert.equal(native.get('key'), 'test');
    nativeFailure = false;
  }
  await adapter.deleteItemAsync('key');
  assert.equal(await adapter.getItemAsync('key'), null);
}
delete globalThis.__storageTest;
console.log('Key storage: browser separation, native availability checks, and no fallback on native errors passed.');