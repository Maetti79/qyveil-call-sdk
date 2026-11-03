import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
const root = new URL('../', import.meta.url);
const html = await readFile(new URL('server/templates/landing-page.html', root), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
new vm.Script(script); // Check syntax of the entire page script.
const context = {};
vm.runInNewContext(script.slice(0, script.indexOf("var lang='de'")) + '\nglobalThis.T = T; })();', context);
const app = JSON.parse(await readFile(new URL('app.json', root), 'utf8')).expo;
const audit = JSON.parse(await readFile(new URL('../../reports/qyveil-1.0.2/AUDIT-REMEDIATION-2026-10-20-SOURCES.json', root), 'utf8'));
assert.equal(audit.nativeHostTestsPassed, 38);
assert.equal(audit.dependencyRegressionsPassed, 12);
assert.deepEqual(audit.scanners.dependencies.raw, { critical: 0, high: 6, moderate: 5, low: 0, info: 0 });
assert.deepEqual(audit.scanners.dependencies.unique, { critical: 0, high: 4, moderate: 3 });
const cargo = await readFile(new URL('crypto/olm-qualification/Cargo.toml', root), 'utf8');
const version = cargo.match(/openmls = \{ version = "=([^"]+)"/)[1];
assert.doesNotMatch(html, /\bOlm\b|vodozemac|mls-rs|upstreamAudit|cryptoDetails|Older authenticated storage|Alte authentifizierte Speicherstände/i,
  'Public HTML must not describe obsolete engines as current; historical audit IDs may be catalogued separately');
for (const lang of ['de', 'en']) {
  const text = context.T[lang].trDoc;
  const current = text.split(lang === 'de' ? '<h2>Historie' : '<h2>History')[0];
  for (const token of ['2026', 'QYVEIL-SECURITY-REVIEW-2026-10-27.md',
    '16', '17', '62', 'PASS']) {
    assert.ok(current.includes(token), `${lang}: current review evidence ${token}`);
  }
  assert.ok(current.includes(lang === 'de' ? 'MITTEL' : 'MEDIUM') ||
    (lang === 'de' && /mittler/i.test(current)), 'finding severity is visible');
  assert.ok(current.includes(lang === 'de' ? '27. Oktober' : '27 October'));
  for (const token of ['Express 5.3.0', 'body-parser 2.4.0', 'GHSA-27r3-jxmh-p828',
    '100 KiB', '8 KiB', '15', '12', 'Zod', 'Rust']) {
    assert.ok(current.includes(token), `${lang}: parser remediation evidence ${token}`);
  }
  assert.doesNotMatch(current, /Offener Server-Abhängigkeitsbefund|Open server dependency finding/);
  assert.ok(current.includes(lang === 'de' ? 'Einmal-Datei' : 'one-time file'));
  assert.ok(current.includes(lang === 'de' ? 'Quellcode korrigiert' : 'corrected in source'),
    'C-01 source remediation must be distinct from native release assurance');
  assert.ok(current.includes(lang === 'de' ? 'kein neuer iPhone-Pass' : 'no rebuilt native archive'),
    'host/core checks cannot imply rebuilt native binaries or new device passes');
  assert.ok(current.includes(lang === 'de' ? 'konfiguriert' : 'configured'));
  assert.ok(/audio/i.test(current) && /video/i.test(current),
    'working call types documented');
  assert.doesNotMatch(current, /checks:<\/strong> pending|Zielprüfungen:<\/strong> ausstehend/i);
  const matrix = context.T[lang].ftBlock;
  assert.equal((matrix.match(/scope="row"/g) ?? []).length, 8, 'seven communication types plus payments');
  assert.ok(matrix.includes('ML-KEM-768') && matrix.includes('ML-DSA-44'));
  for (const key of ['nQuantum', 'pqLink', 'pqEy', 'pqH', 'pqStatus', 'pqNowH', 'pqNow', 'pqHybridH', 'pqHybrid', 'pqChangesH', 'pqChanges', 'pqNextH', 'pqNext', 'pqDate', 'pqEvidence']) {
    assert.ok(context.T[lang][key]?.length, `${lang}: missing post-quantum translation ${key}`);
    assert.ok(html.includes(`data-t="${key}"`), `${key} must be visible on the page`);
  }
  for (const token of ['ML-KEM-768', 'X25519', 'ML-DSA-44', 'ChaCha20-Poly1305', 'SHA-384', '0x0052', '0.6.0', 'RFC 9420', 'FIPS 203', 'FIPS 204']) {
    assert.ok(text.includes(token), `${lang}: missing current protocol parameter ${token}`);
  }
  assert.ok(text.includes(lang === 'de' ? 'Eine formale Zertifizierung' : 'formal certification'));
  assert.ok(context.T[lang].pqStatus.includes(lang === 'de' ? 'Post-Quantum-Signaturen' : 'post-quantum signatures'));
  const summary = Object.entries(context.T[lang]).filter(([key]) => key.startsWith('pq')).map(([, value]) => value).join(' ');
  assert.doesNotMatch(summary, /experiment|audit.*needed|prüfung.*ausstehend/i, 'Product summary must not reintroduce experimental-use notices');
  const messagingText = text.replace(/<h3 id="trust-wallet">[\s\S]*?(?=<\/details>)/, '');
  assert.ok(text.includes('Ed25519'), 'current wallet disclosure identifies classical Stellar signatures');
  assert.doesNotMatch(messagingText + summary, /65100|0\.56\.0|0\.26\.0|Ed25519|AES-128-GCM/, 'Obsolete prototype parameters must not describe current messaging');
  assert.ok(html.includes('id="quantum"') && html.includes('href="#quantum"'));
  assert.ok(text.includes(app.version), 'App version must match project');
  assert.ok(text.includes(lang === 'de' ? 'noch nicht veröffentlicht' : 'has not been released'));
  assert.ok(text.includes(lang === 'de' ? 'ausschließlich vom Entwickler getestet' : 'tested only by its developer'));
  assert.ok(text.includes(` ${app.ios.buildNumber}.`), 'Configured build must match');
  assert.ok(text.includes('GitHub'));
  // The public audio C/WASM PCM qualification is not private ratchet test tooling.
  const publicText = text.replace(/\bC-?\/WASM(?=-PCM-| PCM )/g, 'audio');
  assert.doesNotMatch(publicText, /indexeddb|\bwasm\b|ratchet-lab|browser-to-iphone|web-to-iphone|browser.{0,20}(development|test peer)|private.{0,20}browser/i,
    'Private app test tooling must stay out of public Trust Center; public website browser checks are allowed');
  assert.ok(text.includes(version), 'Pinned crypto library version must match');
  assert.ok(context.T[lang].arVault.includes('AES-256-GCM'), 'Architecture diagram must match current local storage');
  assert.doesNotMatch(context.T[lang].t3p, /XChaCha20-Poly1305/, 'Storage section must not describe the superseded local cipher');
  for (const token of ['TestFlight', '2026', 'WhenPasscodeSetThisDeviceOnly', '38', '16', 'braces', 'node-forge', 'SHA-256', 'AUDIT-REFRESH-2026-10-21.md', 'AUDIT-REMEDIATION-2026-10-20.md', 'AUDIT-REMEDIATION-2026-10-20-SOURCES.json', 'PQ-RELEASE-SECURITY-REVIEW.md', 'PQ-RUNTIME-INTEGRATION.md', 'MPL-2.0']) {
    assert.ok(text.includes(token), `${lang}: missing ${token}`);
  }
  for (const token of lang === 'de'
    ? ['Vorhandene Audits und Tests', 'KI-gestütztes Code-Audit – durchgeführt', 'Praktischer Test-Audit – durchgeführt', 'Separate externe KI-Prüfung – Bericht liegt vor', 'keine Einsicht in App, Quellcode oder Protokollspezifikation']
    : ['Completed audits and tests', 'AI-assisted code audit — performed', 'Practical test audit — performed', 'Separate external AI review — report available', 'does not include inspection of the app, source code or protocol specification']) {
    assert.ok(text.includes(token), `${lang}: missing precise audit scope ${token}`);
  }
  assert.doesNotMatch(text + context.T[lang].pqDate,
    /kein unabhängiges Sicherheitsgutachten|not an independent security assessment|keine unabhängige Prüfung|These reports are not an independent security review/,
    'Do not replace the audit inventory with a blanket missing-audit disclaimer');
  assert.ok(text.includes(lang === 'de' ? '0 kritische, 2 hohe und 0 mittlere' : '0 critical, 2 high and 0 moderate'));
  assert.ok(text.includes(lang === 'de' ? 'Live-Prüfung am 21.10.2026 bestanden' : 'live checks passed 21 October 2026'));
  assert.ok(text.includes(lang === 'de' ? 'kein neuer externer Bericht' : 'no new external report'));
  assert.ok(text.includes(lang === 'de' ? 'Nachrichten-Multi-QR' : 'message multi-QR'));
  assert.ok(text.includes(lang === 'de' ? 'Kamera-Berechtigungsdialog' : 'camera-permission dialog'));
  assert.doesNotMatch(html, /Qyveil (?:does not (?:transport|transmit) messages|transports nothing|transportiert (?:keine Nachrichten|nichts)|überträgt keine Nachrichten)/);
  assert.doesNotMatch(text, /These are historical results, not tests rerun today|still showed the older version|zeigte noch die ältere Fassung/);
  assert.ok(text.includes(lang === 'de' ? 'Sitzungsschlüssel erneuern' : 'Renew session keys'));
  assert.ok(text.includes(lang === 'de' ? 'kein stilles Zurücksetzen' : 'without silently resetting'));
  assert.ok(text.includes(lang === 'de' ? 'gleichzeitige Erneuerungen' : 'concurrent renewals'));
  assert.ok(text.includes(lang === 'de' ? 'Der gemeldete Angriff wurde nicht reproduziert' : 'The reported attack was not reproduced'));
  for (const token of lang === 'de'
    ? ['Gerätetest:', 'Fehlender etablierter Zustand', 'Sitzungserneuerung nach Kompromittierung', 'kein unabhängig verglichener Sicherheitscode']
    : ['Device test:', 'Missing established state', 'Recovery after compromise', 'not an independently compared safety code']) {
    assert.ok(text.includes(token), `${lang}: missing evidence boundary ${token}`);
  }
  assert.ok(text.includes(lang === 'de' ? 'zwischen zwei iPhones' : 'iPhone-to-iPhone'));
  assert.ok(text.includes('Slack'), 'Carrier splitting must not be hidden behind broad compatibility claims');
  assert.ok(text.includes(lang === 'de' ? 'ohne unterbrechende PIN-Abfrage' : 'without an interrupting PIN screen'));
  assert.ok(text.includes(lang === 'de' ? 'Schlüsselerneuerung funktionieren' : 'key renewal work'));
  assert.ok(text.includes(lang === 'de' ? 'genaue Buildzuordnung' : 'exact build mapping'));
  assert.ok(text.includes(lang === 'de' ? 'Beide Personen benötigen Qyveil' : 'Both people need Qyveil'));
  assert.ok(text.includes(lang === 'de' ? 'höchstens zwei vorherige MLS-Epochen' : 'at most two previous MLS epochs'));
  assert.ok(text.includes('cryptlink://'));
  assert.ok(text.includes(lang === 'de' ? 'Zwischenablage' : 'Clipboard'));
  assert.ok(text.includes(lang === 'de' ? 'Tastatur und Diktat' : 'Keyboard and dictation'));
  assert.doesNotMatch(context.T[lang].nQuantum, /Quantum Safe/);
}
console.log('PASS: DE/EN current PQ messaging, source/build versions, pre-release scope, current review boundaries and device-test attribution; no obsolete engine/history or private test-tool copy.');