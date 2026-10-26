import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = await mkdtemp(path.join(tmpdir(), 'qyveil-lab-boundary-'));
try {
  const output = path.join(temp, 'boundary.mjs');
  await build({
    define: { __DEV__: 'false' },
    stdin: { contents: `export * from './lib/ratchet-lab'; export * from './app/+native-intent';`,
      resolveDir: root, loader: 'ts' },
    outfile: output, bundle: true, platform: 'node', format: 'esm', logLevel: 'silent',
    plugins: [{ name: 'browser-test-environment', setup(builder) {
      builder.onResolve({ filter: /^(react-native|expo)$/ }, args => ({ path: args.path, namespace: 'test' }));
      builder.onLoad({ filter: /.*/, namespace: 'test' }, args => ({
        contents: args.path === 'react-native'
          ? `export const Platform={OS:'web'};`
          : `export function requireOptionalNativeModule(){throw new Error('Native module used from browser')}`,
        loader: 'js',
      }));
    }}],
  });
  const api = await import(pathToFileURL(output));
  for (const development of [false, true]) {
    const boundaryOutput = path.join(temp, `availability-${development}.mjs`);
    await build({
      stdin: { contents: `export { browserLabAvailable } from './lib/browser-ratchet';`, resolveDir: root, loader: 'ts' },
      outfile: boundaryOutput, bundle: true, platform: 'node', format: 'esm',
      define: { __DEV__: String(development) },
      banner: { js: 'const Worker = class {};' },
      plugins: [{ name: 'web-platform', setup(builder) {
        builder.onResolve({ filter: /^react-native$/ }, () => ({ path: 'platform', namespace: 'test' }));
        builder.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: `export const Platform = { OS: 'web' };`, loader: 'js' }));
      }}],
    });
    assert.equal((await import(pathToFileURL(boundaryOutput))).browserLabAvailable, development);
  }
  const raw = '{"domain":"qyveil-isolated-test-olm2","text":"Grüße 🌍 & % +","version":2}';
  const link = api.labLink(raw);
  assert.equal(api.unpackLabInput(link), raw);
  assert.equal(api.unpackLabInput(raw), raw);
  const redirected = api.redirectSystemPath({ path: link, initial: true });
  assert.equal(redirected, '/ratchet?old=1');
  for (const invalid of [
    link + '&test=again', link + '#fragment', link + '&extra=1',
    link.replace('cryptlink:', 'https:'), link.replace('ratchet-lab?', 'ratchet-lab/other?'),
    link.replace('ratchet-lab?', 'attacker@ratchet-lab?'),
  ]) assert.throws(() => api.unpackLabInput(invalid));
  assert.throws(() => api.labLink('x'.repeat(api.MAX_LAB_LINK)));
  assert.throws(() => api.unpackLabInput('x'.repeat(api.MAX_LAB_LINK + 1)));
  assert.equal(api.redirectSystemPath({ path: link + '&test=again', initial: false }), '/ratchet?old=1');
  const duplicate = '{"version":2,"version":1}';
  assert.equal(api.unpackLabInput(api.labLink(duplicate)), duplicate, 'Native parser must see duplicate fields intact');
  assert.equal(api.labAvailable, false);
  const productionLink = api.labLink(raw, true);
  assert.equal(api.unpackLabInput(productionLink, true), raw);
  assert.throws(() => api.unpackLabInput(productionLink));
  assert.throws(() => api.unpackLabInput(link, true));
  assert.equal(api.redirectSystemPath({ path: productionLink, initial: true }), '/ratchet?packet=' + encodeURIComponent(raw));
  assert.equal(api.redirectSystemPath({ path: productionLink + '&packet=duplicate', initial: false }), '/ratchet');
  assert.equal(api.ratchetAvailable, false);
  await assert.rejects(api.labRequest({ operation: 'List' }, true));
  await assert.rejects(api.labRead('id', 'receipt', true, true));
  await assert.rejects(api.labRequest({ operation: 'List' }));
  await assert.rejects(api.labRead('id', 'receipt', true));
  const nativeOutput = path.join(temp, 'native-routing.mjs');
  await build({
    define: { __DEV__: 'false' },
    stdin: { contents: `export * from './lib/ratchet-lab'; export { hideRead } from './lib/reading'; export { calls } from 'expo';`,
      resolveDir: root, loader: 'ts' },
    outfile: nativeOutput, bundle: true, platform: 'node', format: 'esm', logLevel: 'silent',
    plugins: [{ name: 'native-module-routing-only', setup(builder) {
      builder.onResolve({ filter: /^(react-native|expo)$/ }, args => ({ path: args.path, namespace: 'test' }));
      builder.onLoad({ filter: /.*/, namespace: 'test' }, args => ({
        contents: args.path === 'react-native' ? `export const Platform={OS:'ios'};` : `
          export const calls=[];
          const module={
            labVersion:()=>2,ratchetVersion:()=>3,
            labRequest:async(value)=>{calls.push('labRequest');return value},
            ratchetRequest:async(value)=>{calls.push('ratchetRequest');return value},
            labRead:async()=>{calls.push('labRead');return '{}'},
            ratchetRead:async()=>{calls.push('ratchetRead');return '{}'},
            labErase:async()=>{calls.push('labErase')},
            ratchetErase:async()=>{calls.push('ratchetErase')},
            labCancel:async()=>{calls.push('labCancel')},
            ratchetCancel:async()=>{calls.push('ratchetCancel')}
          };
          export const requireOptionalNativeModule=()=>module;`,
        loader: 'js',
      }));
    }}],
  });
  const native = await import(pathToFileURL(nativeOutput));
  assert.equal(native.ratchetAvailable, true);
  assert.equal(native.useRatchetHome, true);
  await native.labRequest({ operation: 'Offer' }, true);
  await native.labRead('id', 'receipt', true, true);
  await native.eraseRatchetLab(true);
  assert.deepEqual(native.calls, ['ratchetRequest','ratchetRead','ratchetErase']);
  native.calls.length = 0;
  await native.labRequest({ operation: 'Offer' });
  await native.labRead('id', 'receipt', true);
  await native.eraseRatchetLab();
  assert.deepEqual(native.calls, ['labRequest','labRead','labErase']);
  native.calls.length = 0;
  native.hideRead();
  assert.deepEqual(native.calls, ['labCancel','ratchetCancel']);
  console.log('Native JS routing: real/lab requests, reads and erasure remain separate; lock revokes both. Not a Swift/device test.');
  console.log('Ratchet lab: strict links, bounded input, duplicate preservation, native intent routing and no browser fallback passed.');
} finally { await rm(temp, { recursive: true, force: true }); }