// Runtime-boundary and rendered-copy tests, not physical-iPhone/build evidence.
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
const state = {
  os: 'ios', environment: 'standalone', language: 'de',
  version: '1.0.1', build: '2', missingModule: false, nativeReads: 0,
};
globalThis.__installedBuildTest = state;
const temp = await mkdtemp(path.join(tmpdir(), 'qyveil-installed-build-'));
try {
  const outfile = path.join(temp, 'info.cjs');
  await build({
    entryPoints: [new URL('../components/InstalledBuildInfo.tsx', import.meta.url).pathname],
    outfile, bundle: true, platform: 'node', format: 'cjs',
    plugins: [{ name: 'runtime-boundaries', setup(b) {
      b.onResolve({ filter: /^react$/ }, () => ({ path: require.resolve('react'), external: true }));
      b.onResolve({ filter: /^(react-native|expo-constants|expo-application|@\/components\/ui|@\/hooks\/useColors|@\/providers\/LanguageProvider)$/ },
        args => ({ path: args.path, namespace: 'mock' }));
      b.onLoad({ filter: /.*/, namespace: 'mock' }, args => {
        const prefix = 'const s = globalThis.__installedBuildTest;';
        const modules = {
          'react-native': 'exports.Platform = { get OS() { return s.os; } };',
          'expo-constants': `exports.__esModule = true;
            exports.ExecutionEnvironment = { StoreClient: 'storeClient' };
            exports.default = { get executionEnvironment() { return s.environment; },
              get expoConfig() { throw new Error('Must not read app config'); } };`,
          'expo-application': `s.nativeReads++;
            if (s.missingModule) throw new Error('Native module absent');
            exports.nativeApplicationVersion = s.version; exports.nativeBuildVersion = s.build;`,
          '@/components/ui': "exports.AppText = 'AppText'; exports.Card = 'Card';",
          '@/hooks/useColors': "exports.useColors = () => ({ mutedForeground: '#999' });",
          '@/providers/LanguageProvider': 'exports.useLanguage = () => ({ language: s.language });',
        };
        return { contents: prefix + modules[args.path], loader: 'js' };
      });
    } }],
  });
  async function render() {
    // Re-evaluate the module to simulate a fresh runtime for each case.
    delete require.cache[outfile];
    const { InstalledBuildInfo } = require(outfile);
    let tree;
    await act(async () => { tree = create(React.createElement(InstalledBuildInfo)); });
    const text = JSON.stringify(tree.toJSON());
    await act(async () => { tree.unmount(); });
    return text;
  }
  let text = await render();
  assert.match(text, /1\.0\.1/);
  assert.match(text, /Native Buildnummer/);
  assert.match(text, /"2"/); // Installed older binary; no inference from app.json's Build 3.
  assert.doesNotMatch(text, /"3"/);
  state.language = 'en';
  text = await render();
  assert.match(text, /Native build number/);
  assert.doesNotMatch(text, /TestFlight/, 'Native runtime metadata must not imply TestFlight provenance');

  for (const [os, environment, expected] of [
    ['web', 'standalone', /Browser preview/],
    ['ios', 'storeClient', /Expo Go/],
  ]) {
    state.os = os; state.environment = environment; state.nativeReads = 0;
    text = await render();
    assert.match(text, expected);
    assert.doesNotMatch(text, /1\.0\.1|"2"/);
    assert.equal(state.nativeReads, 0, 'Do not read host/browser metadata as Qyveil binary metadata');
  }
  state.os = 'ios'; state.environment = 'bare'; state.build = null;
  text = await render();
  assert.match(text, /1\.0\.1/);
  assert.match(text, /Unavailable/);
  assert.match(text, /Complete build attribution unavailable/);
  state.version = null;
  text = await render();
  assert.match(text, /Unavailable/);
  state.missingModule = true;
  text = await render();
  assert.match(text, /Complete build attribution unavailable/);
  assert.doesNotMatch(text, /1\.0\.1|"2"|"3"/);
  console.log('PASS: installed runtime metadata, DE/EN rendering, web/Expo Go exclusion, missing/partial native metadata');
} finally {
  delete globalThis.__installedBuildTest;
  await rm(temp, { recursive: true, force: true });
}
