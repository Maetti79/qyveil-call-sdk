// Prevent a UI route from accidentally selecting the isolated test domain
// while the iPhone uses the normal message domain. Never merge old key stores.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const root = new URL('../', import.meta.url);
for (const route of ['(tabs)/index.tsx', 'connect.tsx', 'import.tsx', 'scan.tsx', 'ratchet.tsx']) {
  const source = await readFile(new URL(`app/${route}`, root), 'utf8');
  assert.match(source, /<RatchetScreen production(?:\s|\/|>)/, `${route} must use the iOS-compatible message mode`);
  assert.doesNotMatch(source, /production=\{Platform\.OS/, `${route} must not select a protocol based on platform`);
}
const worker = await readFile(new URL('public/ratchet-wasm/worker.js', root), 'utf8');
assert.match(worker, /production \? 'messages-pq3' : 'lab'/, 'preserve separate production PQ and isolated browser stores');
const screen = await readFile(new URL('components/RatchetScreen.tsx', root), 'utf8');
assert.match(screen, /isBrowser \? t\(' · Browser-Testversion', ' · Browser test version'\)/, 'retain the localized developer-browser label');
console.log('All browser/iOS entry points use message mode; separate PQ/isolated browser storage and developer-browser label preserved.');
