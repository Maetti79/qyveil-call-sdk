// Real production responses + the actual Metro middleware, without Expo startup.
// Local evidence only: this does not verify headers added/removed by hosting.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile, mkdtemp, mkdir, cp, writeFile, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const root = new URL('../', import.meta.url);
const template = await readFile(new URL('server/templates/landing-page.html', root), 'utf8');
const { websiteHeaders } = require('../server/website-security.js');
const hsts = 'max-age=63072000; includeSubDomains';
const hash = body => `'sha256-${createHash('sha256').update(body).digest('base64')}'`;
const blocks = (html, tag) => [...html.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))]
  .map(([, body]) => body);

function checkPage(headers, html, production = true) {
  assert.equal(headers.get('referrer-policy'), 'no-referrer');
  assert.equal(headers.get('x-content-type-options'), 'nosniff');
  assert.equal(headers.get('strict-transport-security'), production ? hsts : null);
  assert.equal(headers.get('content-security-policy-report-only'), null, 'Must enforce CSP');
  const csp = headers.get('content-security-policy');
  assert.ok(csp, 'CSP must be on the HTTP response');
  const directives = Object.fromEntries(csp.split(';').map(s => {
    const [name, ...values] = s.trim().split(/\s+/); return [name, values];
  }));
  for (const directive of ['default-src', 'connect-src', 'object-src', 'base-uri',
    'form-action', 'script-src-attr', 'style-src-attr']) {
    assert.deepEqual(directives[directive], ["'none'"], directive);
  }
  assert.deepEqual(directives['frame-ancestors'], production ? ["'none'"] : undefined);
  assert.deepEqual(directives['img-src'], ["'self'", 'data:']);
  for (const [tag, directive] of [['script', 'script-src'], ['style', 'style-src']]) {
    const bodies = blocks(html, tag);
    assert.equal(bodies.length, 1, `Expected one trusted ${tag} block`);
    assert.deepEqual(directives[directive], bodies.map(hash),
      `Exact delivered ${tag} bytes must be authorized in every language/page`);
  }
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|https:|http:|replit\.com|\*/);
  assert.doesNotMatch(html, /\s(?:style|on[a-z]+)\s*=|<script[^>]+\bsrc\s*=|<base\b/i);
  assert.match(html, /<link rel="icon" type="image\/webp" href="[^"]*(?:\/media\/|__WEBSITE_MEDIA__\/)logo-navy\.webp" id="favicon">/, 'Q shield favicon from the fixed media allowlist');
  assert.match(html, /marker-end="url\(#ahw\)"/, 'Inline SVG local references retained');
  // An injected analytics script, same-origin script or modified inline script
  // has no source/hash permission. Do not authorize observed remote injection.
  assert.ok(!directives['script-src'].includes("'self'"));
  assert.ok(!directives['script-src'].includes(hash(blocks(html, 'script')[0] + '\nalert(1)')));
  assert.ok(!directives['script-src'].includes('https://i.replit.com'));
}

// Exercise the actual middleware with a stub for Expo config only, so app,
// manifest and bundle requests must still pass to Metro without website CSP.
const metroSource = await readFile(new URL('metro.config.js', root), 'utf8');
const config = { server: {} };
const context = {
  __dirname: path.dirname(new URL('metro.config.js', root).pathname),
  URL, module: { exports: {} },
  require: id => id === 'expo/metro-config' ? { getDefaultConfig: () => config }
    : id.startsWith('./') ? require(new URL(id, root).pathname) : require(id),
};
vm.runInNewContext(metroSource, context);
const middleware = config.server.enhanceMiddleware((_req, res) => { res.passed = true; });
function metro(url, headers = {}) {
  const res = {
    writeHead(status, headers) { this.status = status; this.headers = new Headers(headers); },
    end(body) { this.body = body; },
  };
  middleware({ url, headers }, res);
  return res;
}
for (const route of ['/website', '/website/', '/website/trust', '/privacy', '/terms', '/support', '/imprint']) {
  for (const lang of ['de', 'en']) {
    const res = metro(`${route}?lang=${lang}`);
    assert.equal(res.status, 200);
    checkPage(res.headers, res.body, false);
    assert.match(res.body, new RegExp(`<html lang="${lang}">`));
  }
}
for (const [url, headers] of [
  ['/', {}], ['/ratchet', {}], ['/index.bundle?platform=web', {}],
  ['/website?platform=ios', {}], ['/website', { 'expo-platform': 'ios' }],
  ['/website', { accept: 'application/expo+json' }],
]) {
  const res = metro(url, headers);
  assert.equal(res.passed, true, url);
  assert.equal(res.headers, undefined, 'Website headers must not leak into Expo');
}

const temp = await mkdtemp(path.join(tmpdir(), 'qyveil-headers-'));
let child;
try {
  await cp(new URL('server/', root), path.join(temp, 'server'), { recursive: true });
  for (const [file, content] of [
    ['ios/manifest.json', '{"id":"ios-fixture"}'],
    ['android/manifest.json', '{"id":"android-fixture"}'],
    ['asset.js', '/* fixture */'], ['icon.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
  ]) {
    const dest = path.join(temp, 'static-build', file);
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, content);
  }
  // Isolated temporary copy, dynamic port; no change to live workflow settings.
  const source = await readFile(path.join(temp, 'server/serve.js'), 'utf8');
  await writeFile(path.join(temp, 'server/serve.js'),
    source.replace('${port}`', '${server.address().port}`'));
  child = spawn(process.execPath, [path.join(temp, 'server/serve.js')], {
    env: { ...process.env, PORT: '0', BASE_PATH: '/q' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const [output] = await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => { throw new Error('Server exited before listening'); }),
  ]);
  const port = Number(String(output).match(/port (\d+)/)[1]);
  const get = (url, options) => fetch(`http://127.0.0.1:${port}/q${url}`, options);
  for (const route of ['/', '/website', '/website/', ...['trust', 'privacy', 'terms', 'support', 'imprint']
    .flatMap(page => [`/${page}`, `/website/${page}`])]) {
    for (const lang of ['de', 'en']) {
      const response = await get(`${route}?lang=${lang}`);
      assert.equal(response.status, 200);
      const html = await response.text();
      checkPage(response.headers, html);
      assert.match(html, new RegExp(`<html lang="${lang}">`));
      assert.ok(html.includes('href="/q/website/trust?lang=' + lang + '"') ||
        html.includes('href="/q/trust?lang=' + lang + '"'));
    }
  }
  const head = await get('/website', { method: 'HEAD' });
  checkPage(head.headers, template);
  assert.equal(await head.text(), '');
  for (const [url, status, type] of [
    ['/asset.js', 200, 'application/javascript; charset=utf-8'],
    ['/icon.svg', 200, 'image/svg+xml'], ['/missing', 404, null],
    ['/ratchet', 404, 'text/plain; charset=utf-8'], ['/%ZZ', 400, 'text/plain'],
  ]) {
    const response = await get(url);
    assert.equal(response.status, status);
    assert.equal(response.headers.get('content-type'), type);
    assert.equal(response.headers.get('strict-transport-security'), hsts);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  }
  for (const platform of ['ios', 'android']) {
    const response = await get('/manifest', { headers: { 'expo-platform': platform } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-security-policy'), null);
    assert.equal(response.headers.get('strict-transport-security'), hsts);
    assert.equal(response.headers.get('expo-protocol-version'), '1');
    assert.deepEqual(await response.json(), { id: `${platform}-fixture` });
  }
} finally {
  if (child && child.exitCode === null) {
    const exited = once(child, 'exit'); child.kill(); await exited;
  }
  await rm(temp, { recursive: true, force: true });
}
assert.throws(() => websiteHeaders('<html></html>'), /CSP blocks missing/);
console.log('PASS: enforced CSP hashes match all delivered DE/EN pages, SVG/data images, no inline attributes or external scripts, HEAD/assets/errors/HSTS/manifests and Metro/app boundary.');
