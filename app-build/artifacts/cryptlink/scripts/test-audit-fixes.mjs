import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, writeFile, cp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import http from 'node:http';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = await mkdtemp(path.join(tmpdir(), 'qyveil-audit-'));
let child;
try {
  await cp(path.join(root, 'server'), path.join(temp, 'server'), { recursive: true });
  for (const f of ['web/index.html', 'ratchet-wasm/worker.js', 'ios/manifest.json']) {
    const dest = path.join(temp, 'static-build', f);
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, '{}');
  }
  // Allocate an isolated listener without touching the application workflow.
  const source = await readFile(path.join(temp, 'server/serve.js'), 'utf8');
  await writeFile(path.join(temp, 'server/serve.js'), source.replace('${port}`', '${server.address().port}`'));
  child = spawn(process.execPath, [path.join(temp, 'server/serve.js')], { env: { ...process.env, PORT: '0', BASE_PATH: '/' }, stdio: ['ignore', 'pipe', 'inherit'] });
  const port = await new Promise((resolve, reject) => {
    child.stdout.once('data', d => resolve(Number(String(d).match(/port (\d+)/)[1])));
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`Server exited ${code}`)));
  });
  const get = (url, headers = {}) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: url, headers }, res => {
      res.resume(); res.once('end', () => resolve(res.statusCode));
    }).on('error', reject);
  });
  assert.equal(await get('/', { host: '[' }), 400);
  assert.equal(await get('http://['), 400);
  assert.equal(await get('/%ZZ'), 400);
  assert.equal(await get('/'), 200);
  for (const p of ['/web/index.html', '/.//web/index.html', '/x/..//ratchet-wasm/worker.js', '/%77eb/index.html']) {
    assert.equal(await get(p), 404, p);
  }
  assert.equal(await get('/manifest', { 'expo-platform': 'ios' }), 200);
  // Reproduce the boundary flagged by the static scanner: only the two literal
  // platform names may reach manifestPath, never an attacker-supplied path.
  for (const platform of ['../app.json', '../../server/templates/landing-page.html', '%2e%2e', 'ios/../../app.json', 'windows']) {
    assert.equal(await get('/manifest', { 'expo-platform': platform }), 404, platform);
  }

  // Execute the actual worker with real WASM and both protocol domains.
  const generated = await readFile(path.join(root, 'public/ratchet-wasm/qyveil_lab.js'), 'utf8');
  const wasm = await import(`data:text/javascript;base64,${Buffer.from(generated).toString('base64')}`);
  await wasm.default({ module_or_path: await readFile(path.join(root, 'public/ratchet-wasm/qyveil_lab_bg.wasm')) });
  let deliver;
  const self = { postMessage: value => deliver(value), navigator: { locks: { request: async (_key, work) => work() } } };
  const snapshots = new Map();
  const worker = await readFile(path.join(root, 'public/ratchet-wasm/worker.js'), 'utf8');
  const workerUrl = new URL('../public/ratchet-wasm/worker.js', import.meta.url).href;
  vm.runInNewContext(worker.replace(/^import .*;\r?\n/gm, '').replace(/\bimport\.meta\.url\b/g, JSON.stringify(workerUrl)), {
    self, URL, init: async () => {}, BrowserLab: wasm.BrowserLab,
    loadSnapshot: async mode => snapshots.has(mode) ? { snapshot: snapshots.get(mode) } : null,
    saveSnapshot: async (mode, snapshot) => { snapshots.set(mode, snapshot); },
    eraseSnapshot: async mode => { snapshots.delete(mode); },
  });
  const request = (operation, production) => new Promise((resolve, reject) => {
    deliver = v => v.error ? reject(new Error(v.error)) : resolve(JSON.parse(v.result));
    self.onmessage({ data: { id: 1, request: JSON.stringify({ operation }), production } });
  });
  await request('Offer', false); await request('Offer', true);
  await request('Erase', false);
  assert.equal((await request('List', false)).connections.length, 0);
  assert.equal((await request('List', true)).connections.length, 1);
  await request('Offer', false);
  await request('Erase', true);
  assert.equal((await request('List', false)).connections.length, 1);
  assert.equal((await request('List', true)).connections.length, 0);
  await request('Erase', false);
  // Source tripwire: completion must clear busy state even while unfocused.
  const screen = await readFile(path.join(root, 'components/RatchetScreen.tsx'), 'utf8');
  assert.match(screen, /finally \{\s*working\.current = false;\s*setBusyKey\(''\);/);
  const adapter = await readFile(path.join(root, 'lib/ratchet-lab.ts'), 'utf8');
  assert.match(adapter, /return eraseBrowserLab\(production\)/);
  console.log('PASS: malformed requests, stale export bypasses, both real WASM reset directions, focus cleanup source tripwire.');
} finally {
  if (child && child.exitCode === null) {
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.kill(); await exited;
  }
  await rm(temp, { recursive: true, force: true });
}