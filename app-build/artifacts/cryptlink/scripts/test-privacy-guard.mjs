import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Adapter contract tests, NOT UIKit/device verification.
for (const scenario of ['web', 'missing', 'ready', 'ready-fails', 'hide-fails']) {
  let hides = 0;
  globalThis.__privacyTest = {
    platform: scenario === 'web' ? 'web' : 'ios',
    module: scenario === 'missing' ? null : {
      ready: async () => scenario !== 'ready-fails',
      hide: async () => { hides++; if (scenario === 'hide-fails') throw new Error('failure'); },
    },
  };
  const mocks = {
    'react-native': `export const Platform={OS:globalThis.__privacyTest.platform};`,
    expo: `export const requireOptionalNativeModule=name=>name==='CryptLinkPrivacy'?globalThis.__privacyTest.module:null;`,
  };
  const result = await build({
    stdin: {
      contents: `export * from './lib/guard'; export * from './lib/reading';`,
      resolveDir: new URL('..', import.meta.url).pathname,
    },
    bundle: true, write: false, platform: 'node', format: 'esm',
    banner: { js: `// ${scenario}` },
    plugins: [{ name: 'privacy-test', setup(b) {
      b.onResolve({ filter: /.*/ }, a => mocks[a.path] ? { path: a.path, namespace: 'mock' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'mock' }, a => ({ contents: mocks[a.path], loader: 'js' }));
    } }],
  });
  const api = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
  if (['missing', 'ready-fails'].includes(scenario)) {
    await assert.rejects(api.requirePrivacy, /Kein unsicherer Ersatzmodus/);
  } else {
    await api.requirePrivacy();
    const current = api.beginRead();
    assert.equal(current(), true);
    api.hideRead();
    assert.equal(current(), false);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(hides, scenario === 'web' ? 0 : 2);
    if (scenario === 'hide-fails') await assert.rejects(api.requirePrivacy, /Kein unsicherer Ersatzmodus/);
  }
  for (const seconds of [1, 2, 5, 10, 15, 30, 60, 120, 300]) {
    const d = api.readDeadline(0, 1000, seconds);
    assert.equal(d.expired(seconds * 1000 - 1, 1000), false);
    assert.equal(d.expired(seconds * 1000, 1000), true);
    assert.equal(d.expired(0, 1000 + seconds * 1000), true);
    assert.equal(d.expired(0, 999), true);
  }
  for (const invalid of [-1, 0, 301, 1.5, NaN, Infinity, '15']) assert.throws(() => api.readDeadline(0, 0, invalid));
}
// Source tripwires complement tests above; they do not compile or execute Swift.
const swift = readFileSync(new URL('../modules/cryptlink-guard/ios/CryptLinkPrivacyModule.swift', import.meta.url), 'utf8');
const view = readFileSync(new URL('../modules/cryptlink-guard/ios/CryptLinkPrivacyView.swift', import.meta.url), 'utf8');
assert.match(swift, /willResignActiveNotification/);
assert.match(swift, /willDeactivateNotification/);
assert.match(swift, /capturedDidChangeNotification/);
assert.match(swift, /\(1\.\.\.300\)\.contains\(seconds\)/);
assert.match(swift, /token = nil \/\/ One-shot/);
assert.match(view, /GuardClock.now \+ Double\(seconds\)/);
assert.match(view, /forMode: \.common/);
assert.match(view, /content\.text = nil/);
assert.match(view, /content\.font = \.systemFont\(ofSize: 16, weight: \.regular\)/);
assert.match(view, /backgroundColor = \.clear/);
const viewEvents = swift.match(/Events\("onVisibility"[^)]*\)/)?.[0] ?? '';
for (const event of ['onVisibility', 'onContentHeight', 'onMediaConsumed']) {
  assert.ok(viewEvents.includes(`"${event}"`), `Native privacy view exposes ${event}`);
}
assert.match(view, /onContentHeight\(\["height": Double\(height\)\]\)/);
assert.match(view, /let height = max\(24, contentHeight\)/);
assert.doesNotMatch(view, /UIScrollView/);
assert.match(view, /addSubview\(content\)/);
assert.match(view, /bounds\.width - copyWidth/);
assert.doesNotMatch(view, /min\(330/);
assert.match(view, /isOpaque = false/);
assert.match(view, /func measureContentHeight\(\) -> Double/);
assert.match(view, /layoutIfNeeded\(\)/);
assert.match(swift, /AsyncFunction\("measureContentHeight"\)/);
const reader = readFileSync(new URL('../components/LabReader.tsx', import.meta.url), 'utf8');
assert.match(reader, /\[contentHeight, setContentHeight\] = useState\(24\)/);
assert.match(reader, /await nativePrivacy\.measureContentHeight\(privacyID\)/);
assert.match(reader, /backgroundColor: 'transparent'/);
assert.doesNotMatch(reader, /Math\.min\(330/);
assert.match(view, /func openMap\(completion:/);
assert.match(view, /checkDeadline\(\)\s+guard deadline != nil, \(parallel \|\| PrivacySession.owner === self\), PrivacySession.safe,\s+let text = content.text/);
assert.match(view, /url\.host = "maps\.apple\.com"/);
assert.match(view, /abs\(latitude\) <= 90, abs\(longitude\) <= 180/);
assert.match(reader, /visible && hasLocation && <OpenLocation/);
assert.match(reader, /await nativePrivacy.openMap\(privacyID\)/);
console.log('Privacy adapter, revocation, deadline and native source tripwire tests passed (not device verification).');