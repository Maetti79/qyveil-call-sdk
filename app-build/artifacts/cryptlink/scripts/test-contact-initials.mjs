import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';

const result = await build({
  entryPoints: [new URL('../lib/contact-initials.ts', import.meta.url).pathname],
  bundle: true, write: false, format: 'esm', platform: 'node',
});
const { contactInitials } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
for (const [name, expected] of [
  ['Anna Müller', 'AM'], ['dennis mittmann', 'DM'], ['Anna Maria Müller', 'AM'],
  ['Anna', 'A'], ['  Anna   Müller  ', 'AM'], ['Anna\tMüller', 'AM'],
  ['Anna\nMüller', 'AM'], ['Anna\u00a0Müller', 'AM'], ['Änne Öztürk', 'ÄÖ'],
  ['李 明', '李明'], ['𐐨 Smith', '𐐀S'], ['', ''], ['   ', ''],
]) assert.equal(contactInitials(name), expected, JSON.stringify(name));

const screen = await readFile(new URL('../components/RatchetScreen.tsx', import.meta.url), 'utf8');
assert.ok(screen.includes('contactInitials(label(peer))'), 'conversation and manage-contact headers use initials');
assert.ok(screen.includes('contactInitials(label(p))'), 'contact-list circles use the same initials');
assert.ok(!screen.includes('.slice(0, 1).toUpperCase()'), 'old one-letter avatar logic is removed');
console.log('PASS: shared contact initials, single/multiple words, whitespace, Unicode and both avatar locations.');
