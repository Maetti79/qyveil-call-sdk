import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
const result = await build({ entryPoints: [new URL('../lib/image-attachments/filename.ts', import.meta.url).pathname],
  bundle: true, write: false, platform: 'node', format: 'esm' });
const { imageFilename } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
assert.equal(imageFilename(new Date(2026, 9, 25, 7, 4, 3).getTime()), '2026-10-25_070403.jpg');
assert.equal(imageFilename(new Date(2026, 0, 2, 0, 0, 0).getTime()), '2026-01-02_000000.jpg');
for (const value of [undefined, NaN, Infinity, -1, 0, 999999999999999]) {
  assert.match(imageFilename(value), /^\d{4}-\d{2}-\d{2}_\d{6}\.jpg$/);
}
const native = await readFile(new URL('../modules/cryptlink-guard/ios/CryptLinkPrivacyView.swift', import.meta.url), 'utf8');
assert.match(native, /fileBytes = data; fileName = imageName/);
assert.match(native, /Set\(value\.keys\) == Set\(\["base64", "name"\]\)/);
const reader = await readFile(new URL('../components/LabReader.tsx', import.meta.url), 'utf8');
assert.match(reader, /imageFilenameVersion\?\.\(\) === 1[\s\S]*?JSON\.stringify\(\{ base64: image\.base64, name: image\.name \}\) : image\.base64/);
const browser = await readFile(new URL('../components/BrowserLabReader.tsx', import.meta.url), 'utf8');
assert.match(browser, /a\.download = file\?\.name \?\? image!\.name/);
console.log('PASS: local timestamp image filenames, invalid-date fallback, safe native names, capability-gated display and browser export.');
