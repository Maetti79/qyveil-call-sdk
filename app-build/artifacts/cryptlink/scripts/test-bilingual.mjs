import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { translate } from '../lib/translations.ts';

const root = new URL('../', import.meta.url).pathname;
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const walk = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const german = /[äöüÄÖÜß]|\b(?:Nachrichten|Einstellungen|verschlüsselt|Schlüssel|Kopplung|Berechtigungen|Anfordern|Anbieten)\b/;
const neutral = new Set(['Qyveil', 'Qyveil · Wallet', 'Wallet', 'Wallet (Stellar)', 'Audio',
  'Audio · BulkPHY', 'Phone-to-Phone', 'Push', 'Mainnet', 'XLM ·', 'Hash', 'Hash:', 'Memo',
  'Ledger', 'G…', '10 s', 'HH:mm']);
let tables = 0, pairs = 0, uiStrings = 0;
function object(node) {
  while (node && (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node))) node = node.expression;
  return node && ts.isObjectLiteralExpression(node) ? node : null;
}
function members(node) {
  return new Map(node.properties.filter(ts.isPropertyAssignment).map(p => [p.name.text, p.initializer]));
}
function pair(de, en, label) {
  const d = object(de), e = object(en);
  if (!d || !e || d.properties.some(ts.isSpreadAssignment) || e.properties.some(ts.isSpreadAssignment)) return;
  const dm = members(d), em = members(e);
  assert.deepEqual([...dm.keys()].sort(), [...em.keys()].sort(), `${label}: German/English dictionary keys differ`);
  tables++;
  for (const [key, value] of dm) pair(value, em.get(key), `${label}.${key}`);
}
for (const file of [...walk('components'), ...walk('app'), ...walk('lib'), ...walk('providers')].filter(f => /\.(ts|tsx)$/.test(f))) {
  const sf = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
  const at = n => `${file}:${sf.getLineAndCharacterOfPosition(n.pos).line + 1}`;
  const checkUI = (source, node) => {
    // Before a language has been selected, this bootstrap screen deliberately
    // presents both choices and its storage error in both languages.
    if (file === 'providers/LanguageProvider.tsx') return;
    const text = source.replace(/&apos;/g, "'").replace(/\s+/g, ' ').trim();
    if (!/[A-Za-zÄÖÜäöüß]/.test(text)) return;
    uiStrings++;
    assert.ok(neutral.has(text) || translate(text, 'de') !== translate(text, 'en'), `${at(node)}: UI string has no translation: ${text}`);
  };
  function visit(n) {
    if (ts.isObjectLiteralExpression(n)) {
      const m = members(n);
      if (m.has('de') && m.has('en')) pair(m.get('de'), m.get('en'), at(n));
    }
    if (ts.isConditionalExpression(n) && /\b(en|english|language|locale)\b/.test(n.condition.getText(sf)))
      pair(n.whenTrue, n.whenFalse, at(n));
    if (ts.isCallExpression(n) && /^(?:t|tr|text)$/.test(n.expression.getText(sf)) &&
        n.arguments.length >= 2 && n.arguments.slice(0, 2).every(ts.isStringLiteral)) {
      const [de, en] = n.arguments;
      assert.ok(de.text.trim() && en.text.trim(), `${at(n)}: empty bilingual string`);
      assert.ok(!german.test(en.text), `${at(n)}: German text in English argument: ${en.text}`);
      pairs++;
    }
    if (ts.isJsxText(n) && n.text.trim()) checkUI(n.text, n);
    if (ts.isJsxAttribute(n) && /^(label|title|placeholder|accessibilityLabel|accessibilityHint)$/.test(n.name.text) &&
        n.initializer && ts.isStringLiteral(n.initializer)) checkUI(n.initializer.text, n);
    ts.forEachChild(n, visit);
  }
  visit(sf);
}
for (const source of [
  'Browser-Testmodus · kein nativer Aufnahme- oder App-Wechsel-Schutz',
  'Geschützter Speicher konnte nicht gesperrt werden. App schließen.',
  'Bitte deine achtstellige PIN eingeben.',
  'Bitte 0 bis 300 ganze Sekunden eingeben.',
  'Bitte 1 bis 300 ganze Sekunden eingeben.',
  'Nativer Leseschutz fehlt. Nachrichten benötigen einen neuen iPhone-Build.',
  'Bitte die neue iPhone-Version installieren. Nativer PIN-Schutz ist nicht verfügbar.',
  'Nachricht gesperrt: App inaktiv, Aufnahme/Spiegelung erkannt oder Lesefreigabe abgelaufen.',
]) assert.ok(!german.test(translate(source, 'en')), `Untranslated error/hint: ${source}`);
for (const source of ['Testpaket zu groß / Test packet too large',
  'Kein gültiger Nachrichtenlink / Not a valid message link',
  'PIN temporarily blocked / PIN vorübergehend gesperrt']) {
  assert.ok(!translate(source, 'de').includes(' / '));
  assert.ok(!translate(source, 'en').includes(' / '));
}

// The same dictionaries used by the production server renderer.
const script = read('server/templates/landing-page.html').match(/<script>([\s\S]*?)<\/script>/)[1];
const context = {};
vm.runInNewContext(script.slice(0, script.indexOf("var lang='de'")) + '\nthis.copy=T;})();', context, { timeout: 1000 });
const { de, en } = context.copy;
assert.deepEqual(Object.keys(de).sort(), Object.keys(en).sort(), 'Website translation keys');
for (const key of Object.keys(de)) {
  assert.ok(typeof de[key] === 'string' && de[key].trim() && typeof en[key] === 'string' && en[key].trim(), `Website ${key}`);
  assert.ok(!german.test(en[key].replace(/<address\b[^>]*>[\s\S]*?<\/address>/g, '')), `German copy in English website field ${key}`);
}

// Actual Expo locale-file resolver, not just a check for filenames.
const require = createRequire(import.meta.url);
const plugins = require.resolve('@expo/config-plugins', { paths: [path.dirname(require.resolve('expo/package.json'))] });
const { getResolvedLocalesAsync } = require(path.join(path.dirname(plugins), 'utils/locales.js'));
const app = JSON.parse(read('app.json')).expo;
const { localesMap } = await getResolvedLocalesAsync(root, app.locales, 'ios');
assert.deepEqual(Object.keys(localesMap).sort(), ['de', 'en']);
assert.deepEqual(Object.keys(localesMap.de).sort(), Object.keys(localesMap.en).sort());
for (const [key, text] of Object.entries(localesMap.en)) {
  assert.ok(text.trim() && !german.test(text), `English iOS permission ${key}`);
  assert.notEqual(text, localesMap.de[key], `iOS permission not translated: ${key}`);
}
for (const [key, text] of Object.entries(app.ios.infoPlist).filter(([key]) => key.endsWith('UsageDescription')))
  assert.equal(localesMap.de[key], text, `Missing German iOS permission: ${key}`);
for (const [plugin, field, key] of [['expo-camera', 'cameraPermission', 'NSCameraUsageDescription'],
  ['expo-local-authentication', 'faceIDPermission', 'NSFaceIDUsageDescription']]) {
  assert.equal(app.plugins.find(p => Array.isArray(p) && p[0] === plugin)[1][field], localesMap.de[key]);
}
assert.deepEqual(app.ios.infoPlist.CFBundleLocalizations.slice().sort(), ['de', 'en']);
const resource = language => Object.fromEntries([...read(`modules/qyveil-ratchet-probe/ios/Resources/${language}.lproj/Localizable.strings`)
  .matchAll(/"([^"]+)"\s*=\s*"([^"]+)";/g)].map(m => [m[1], m[2]]));
assert.deepEqual(Object.keys(resource('de')).sort(), Object.keys(resource('en')).sort());
for (const value of Object.values(resource('en'))) assert.ok(!german.test(value));
let swiftPairs = 0;
for (const file of walk('modules/qyveil-ratchet-probe/ios').filter(f => f.endsWith('.swift'))) {
  for (const match of read(file).matchAll(/\b(?:text|tr)\(\s*"((?:\\.|[^"\\])*)"\s*,\s*"((?:\\.|[^"\\])*)"/g)) {
    assert.ok(match[1].trim() && match[2].trim(), `${file}: empty native translation`);
    assert.ok(!german.test(match[2]), `${file}: German in native English copy: ${match[2]}`);
    swiftPairs++;
  }
}
console.log(`PASS bilingual audit: ${tables} app dictionary pairs, ${pairs} inline pairs, ${uiStrings} static UI labels, ${Object.keys(de).length} website keys, ${Object.keys(localesMap.en).length} Expo-resolved iOS permissions, ${swiftPairs} native text pairs and notification-resource parity.`);
