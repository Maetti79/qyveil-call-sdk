import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, copyFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { renderWebsite, websiteRoute } = require('../server/website.js');
const root = new URL('../', import.meta.url);
const template = await readFile(new URL('server/templates/landing-page.html', root), 'utf8');
for (const lang of ['de', 'en']) {
  const home = renderWebsite(template, { base: '/website', lang }).split('<script>')[0];
  const techPage = renderWebsite(template, { page: 'tech', base: '/website', lang }).split('<script>')[0];
  const homeMain = home.slice(home.indexOf('<main id="home"'), home.indexOf('</main>'));
  for (const text of lang === 'de' ? [
    'Weniger Schritte. Mehr Möglichkeiten.', 'Nativer iOS-Bildschirmschutz',
    'Tippen Sie auf die Nachrichtenkarte', 'animierte Folge von QR-Codes',
    'Nur per QR-Code', 'iPhone-Direktübertragung (Senden)', 'iPhone-Direktübertragung (Empfangen)', 'Deeplink',
    'QR-Code anzeigen, Kopieren, Teilen', 'QR-Code scannen, Einfügen',
    'gegenseitiges Scannen der Prüf-QR-Codes',
    'Wiederaufnahme und laufendem Abbruch sind noch offen',
    'Geräteprüfung des erweiterten Bildschirmschutzes steht noch aus',
  ] : [
    'Fewer steps. More ways to connect.', 'Native iOS screen protection',
    'Tap the message card to reveal plaintext', 'animated sequence of QR codes',
    'QR-code only', 'nearby iPhone transfer (send)', 'nearby iPhone transfer (receive)', 'Deeplink',
    'Show QR code, Copy, Share', 'Scan QR code, Paste',
    'scanning each other’s verification QR codes',
    'Recovery and in-flight cancellation fixes remain open',
    'Device verification of the expanded screen protection is still pending',
  ]) assert.ok(techPage.includes(text), `Missing Tech Center server-rendered ${lang} feature/status copy: ${text}`);
  assert.ok(techPage.indexOf('class="fc fc-w"') < techPage.indexOf('id="architecture-details"'),
    'simple flow comes before optional technical detail');
  assert.ok(techPage.indexOf('id="dm"') < techPage.indexOf('id="architecture-details"'),
    'animation remains visible before collapsed architecture');
  assert.doesNotMatch(techPage.match(/<details[^>]+id="architecture-details"[^>]*>/)[0], /\bopen\b/,
    'technical architecture starts collapsed');
  const architecture = techPage.split('id="architecture-details"')[1].split('</details>')[0];
  assert.doesNotMatch(architecture, /\b0[1-5] ·/, 'architecture blocks are not misleading numbered steps');
  const transport = architecture.split('id="architecture-transport"')[1]
    .split('<div class="arch-card arch-device arch-rx">')[0];
  assert.doesNotMatch(transport, /arRatchet|architecture-ratchet|MLS ratchet|MLS-Ratchet/,
    'MLS state is not a transport feature');
  assert.ok(architecture.includes('id="architecture-ratchet"'));
  assert.ok(architecture.includes(lang === 'de' ? 'Gerätetest ausstehend' : 'Device test pending'));
  assert.doesNotMatch(homeMain, /Phone-2-Phone|Phone-to-Phone|\bTräger\b/,
    'public transport terminology is consistent');
  if (lang === 'de') assert.doesNotMatch(home + techPage, /\b(?:Du|du|Dein|dein|Deines|deines)\b/,
    'German copy uses the formal address throughout');
  // Homepage: story only. Diagrams, ciphertext demo and algorithm names live in the Tech Center.
  const must = lang === 'de' ? ['Manche Gespräche brauchen', 'Vertraulich schreiben. Einfach im Alltag.', 'Kontakt verbinden', 'Nachricht schreiben', 'Übertragungsweg wählen', 'Empfangen und lesen', 'Vor Ort', 'Aus der Ferne', 'Ohne Internet', 'noch nicht im App Store erhältlich', 'Zur Veröffentlichung informieren lassen', 'Identität persönlich prüfen', 'Post-Quantum-Schutz', 'Verschlüsselter Speicher auf Ihrem iPhone', 'Kein Nachrichtenpostfach']
    : ['Some conversations need', 'High-security private communication, made simple', 'Pair in person', 'Write a message', 'Choose how to send', 'Receive and read', 'Together', 'Remote', 'Without internet', 'not released yet', 'Ask about the release', 'Personally verified contacts', 'Post-quantum protection', 'Locally encrypted storage', 'No Qyveil mailbox'];
  for (const text of must) assert.ok(homeMain.includes(text), `Homepage story missing ${lang}: ${text}`);
  assert.ok(homeMain.indexOf('id="situations"') < homeMain.indexOf('id="problem"') && homeMain.indexOf('id="problem"') < homeMain.indexOf('id="solution"') && homeMain.indexOf('id="solution"') < homeMain.indexOf('id="experience"') && homeMain.indexOf('id="experience"') < homeMain.indexOf('id="trust-overview"') && homeMain.indexOf('id="trust-overview"') < homeMain.indexOf('class="cta"'), 'narrative order');
  assert.doesNotMatch(homeMain, /id="dm"|architecture-details|class="fc |ChaCha20|AES-256-GCM|ML-KEM|X-Wing|qv1:|\b128\b|Argon2/, 'technical detail stays out of the homepage');
  assert.doesNotMatch(homeMain, /Kontakte?\b[^<.]{0,40}\b(acht|8)\b|\b(eight|8)\b[^<.]{0,30}contacts/i, 'no eight-contact maximum on the website');
  assert.doesNotMatch(home + techPage, /\b(?:acht|eight|8)\b[^<.]{0,24}(?:Kontakte|contacts)|(?:maximal|höchstens|at most|up to)[^<.]{0,24}(?:Kontakte|contacts)/i);
  assert.ok(homeMain.includes('mailto:dennismittmann79@googlemail.com?subject=Qyveil%20Ver'), 'CTA uses real release-inquiry email');
  assert.doesNotMatch(homeMain, /Warteliste|waitlist|apps\.apple\.com|App Store (?:herunterladen|download)|Jetzt laden/i, 'no fake waitlist or store URL');
  assert.doesNotMatch(home + techPage, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u, 'no emoji');
  for (const t of [homeMain, techPage]) assert.doesNotMatch(t, /<script\b[^>]*\bsrc=|https?:\/\/(?!www\.w3\.org)/, 'no external resources');
  // Tech Center
  for (const id of ['tech-pairing', 'tech-keys', 'tech-content', 'tech-transport', 'tech-storage', 'tech-infra', 'how', 'quantum', 'pin', 'honest', 'dm', 'architecture-details'])
    assert.ok(techPage.includes(`id="${id}"`), `Tech Center anchor ${id}`);
  const techBody = techPage.split('id="v-tech"')[1].split('</article>')[0];
  assert.ok(techBody.indexOf('class="plain"') < techBody.indexOf('class="deep"'), 'plain language precedes details');
  for (const token of ['ChaCha20-Poly1305', 'AES-256-GCM', 'ML-KEM-768', 'ML-DSA-44', 'X-Wing', 'STUN', 'TURN', '128'])
    assert.ok(techBody.includes(token), `Tech token ${token}`);
  assert.match(techBody, lang === 'de' ? /MLS-Suite verwendet[^<]*ChaCha20-Poly1305[^<]*Die lokale Speicherung ist davon getrennt und nutzt AES-256-GCM/ : /MLS suite uses[^<]*ChaCha20-Poly1305[^<]*Local storage is separate and uses AES-256-GCM/, 'MLS vs local storage ciphers');
  assert.ok(techBody.includes(lang === 'de' ? 'Standardisiert:' : 'Standardized:') && techBody.includes(lang === 'de' ? 'Als Entwurf integriert:' : 'Integrated as a draft:'));
  assert.ok(techBody.includes(lang === 'de' ? 'Kein Nachrichten-Postfach' : 'No message mailbox') && techBody.includes(lang === 'de' ? 'Metadaten' : 'Metadata'));
  assert.doesNotMatch(techBody, /Kontakte? (?:sind|ist) auf (?:acht|8)|limited to (?:eight|8) contacts/i);
  assert.ok(techPage.includes(`href="/website/tech?lang=${lang}#quantum"`) || techPage.includes('id="quantum"'), 'old #quantum anchor resolves to the Tech Center');
  assert.ok(home.includes(`href="/website/tech?lang=${lang}#how"`) || home.includes(`href="/website/tech?lang=${lang}"`), 'home links to Tech Center');
  assert.ok(home.includes(`href="/website/contact?lang=${lang}"`) && home.includes(`href="/website/trust?lang=${lang}"`));
}
const headings = {
  de: ['Trust Center', 'Datenschutz', 'Nutzungsbedingungen', 'Support', 'Impressum'],
  en: ['Trust Center', 'Data privacy', 'Terms of use', 'Support', 'Imprint'],
};
const pages = ['trust', 'privacy', 'terms', 'support', 'imprint'];
for (const lang of ['de', 'en']) for (const [i, page] of pages.entries()) {
  const html = renderWebsite(template, { page, base: '/website', lang });
  const visible = html.split('<script>')[0];
  assert.ok(visible.includes(`<html lang="${lang}">`));
  assert.ok(visible.includes(`<title>${headings[lang][i]} – Qyveil</title>`));
  assert.ok(visible.includes(`class="legal on" id="v-${page}"`));
  assert.ok(visible.includes('<main id="home" class="off">'));
  assert.ok(visible.includes('href="/website/trust?lang=' + lang + '"'));
  assert.ok(visible.includes(`href="/website/${page}?lang=en"`));
  const body = visible.match(new RegExp(`id="v-${page}"[\\s\\S]*?<div class="doc"[^>]*>([\\s\\S]*?)</article>`))[1];
  assert.ok(body.length > 200, 'Document must not require script execution');
  if (page === 'trust') {
    assert.ok(body.includes('OpenMLS 0.9.1'));
    assert.ok(body.includes('cryptlink://'));
    assert.ok(body.includes('Keychain'));
    assert.ok(body.includes(lang === 'de' ? 'Öffentliches Nachweisregister' : 'Public evidence register'));
    assert.ok(body.includes('1.02 (8)') && body.includes('1.02 (9)'));
    assert.ok(body.includes(lang === 'de' ? '1.03 ist die geplante Release-Version' : '1.03 is the planned release version'));
    assert.equal((body.match(/<details>/g) || []).length, 4, 'Four public report summaries must be server-rendered');
    assert.ok(body.includes('E1') && body.includes('E2') && body.includes('E3') && body.includes('E4'));
    assert.ok(body.includes(lang === 'de' ? 'nicht erneut auf Geräten ausgeführt' : 'not rerun on devices'));
    assert.ok(body.includes(lang === 'de' ? 'nicht alle Browser-Funktionen oder die iOS-App' : 'not every browser feature or the iOS app'));
    assert.ok(body.includes(lang === 'de' ? '38 Rust-Hosttests, 16 Abhängigkeits-Sicherheitsregressionen' : '38 Rust host tests, 16 dependency-security regressions'));
    assert.ok(body.includes(lang === 'de' ? 'acht Antworten' : 'eight responses'));
  }
  if (page === 'imprint') assert.ok(body.includes('<address>'));
  if (page === 'privacy') {
    assert.ok(body.includes(lang === 'de' ? 'URL-Parameter' : 'URL parameter'));
    assert.ok(body.includes(lang === 'de' ? 'Die Qyveil-App' : 'The Qyveil app'));
    assert.ok(body.includes(lang === 'de' ? 'Server-Logdaten' : 'server log data'));
    assert.doesNotMatch(body, /analytics|umami|i\.replit\.com|Analyse-Skript/i);
  }
}
assert.doesNotMatch(template, /analytics|umami|i\.replit\.com|Analyse-Skript/i,
  'Next-publication privacy and audit copy must not retain the superseded finding');
// No external scripts or unsupported blanket privacy promises. Production
// remains subject to separate acceptance after the authorized publication.
assert.doesNotMatch(template, /<script\b[^>]*\bsrc\s*=/i);
assert.doesNotMatch(template, /\bumami\s*\.\s*track\s*\(/);
assert.doesNotMatch(template, /Diese Seite bindet keine externen Schriftarten, Analyse- oder Tracking-Dienste ein/);
assert.doesNotMatch(template, /This page loads no external fonts, analytics or tracking services/);
assert.doesNotMatch(template, /Sprachwahl wird ausschließlich lokal|language choice is stored only locally/);
assert.equal(websiteRoute('/ratchet'), null);
assert.equal(websiteRoute('/website/../../app.json'), null);
assert.throws(() => renderWebsite(template, { page: '__proto__' }));
assert.match(renderWebsite(template, { lang: '<script>' }), /<html lang="de">/);

// Actual production HTTP routes, including prefix preservation and no native
// manifest interception of the information pages.
// Tech Center and combined Contact & Imprint routes, legacy routes and anchors.
assert.deepEqual(websiteRoute('/tech'), { page: 'tech', base: '' });
assert.deepEqual(websiteRoute('/website/contact/'), { page: 'contact', base: '/website' });
for (const legacy of ['support', 'imprint']) assert.deepEqual(websiteRoute('/website/' + legacy), { page: legacy, base: '/website' });
for (const lang of ['de', 'en']) {
  const contact = renderWebsite(template, { page: 'contact', base: '/website', lang }).split('<script>')[0];
  assert.ok(contact.includes('class="legal on" id="v-contact"'));
  assert.ok(contact.includes('<address>') && contact.includes('mailto:dennismittmann79@googlemail.com'), 'contact page keeps address and email');
  assert.ok(contact.includes(`href="/website/privacy?lang=${lang}"`) && contact.includes(`href="/website/terms?lang=${lang}"`), 'privacy and terms stay reachable');
  assert.ok(contact.includes(lang === 'de' ? 'Angaben gemäß § 5 DDG' : 'Information pursuant to § 5 DDG'), 'imprint text preserved');
  assert.ok(contact.includes('<noscript><nav aria-label="Language" class="noscript-language"><a href="/website/contact?lang=de">Deutsch</a> · <a href="/website/contact?lang=en">English</a></nav></noscript>'));
  const tech = renderWebsite(template, { page: 'tech', base: '/website', lang }).split('<script>')[0];
  assert.ok(tech.includes(`<html lang="${lang}">`) && tech.includes('class="legal on" id="v-tech"') && tech.includes('<main id="home" class="off">'));
  assert.ok(tech.includes('<noscript><nav aria-label="Language" class="noscript-language"><a href="/website/tech?lang=de">Deutsch</a> · <a href="/website/tech?lang=en">English</a></nav></noscript>'));
  assert.ok(tech.includes(`<title>Tech Center – Qyveil</title>`));
  assert.ok(tech.includes(`href="/website/tech?lang=${lang}#how"`), 'legacy home anchors resolve to Tech Center');
  const probe = renderWebsite(template.replace('<a class="back" href="#top"', '<a href="#quantum">q</a><a href="#pin">p</a><a class="back" href="#top"'), { base: '/website', lang }).split('<script>')[0];
  assert.ok(probe.includes(`href="/website/tech?lang=${lang}#quantum"`) && probe.includes(`href="/website/tech?lang=${lang}#pin"`), 'old #quantum/#pin anchors route to Tech Center');
  for (const page of ['support', 'imprint']) {
    const legacy = renderWebsite(template, { page, base: '/website', lang }).split('<script>')[0];
    assert.ok(legacy.includes(`class="legal on" id="v-${page}"`) && legacy.includes('mailto:dennismittmann79@googlemail.com'));
  }
}
// Responsive and accessibility invariants in the shared template.
assert.match(template, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
assert.match(template, /@media\(max-width:620px\)\{\.sits,\.stepsx\{grid-template-columns:1fr\}/);
assert.match(template, /@media\(max-width:900px\)[^{]*\{[^}]*\.hero\{grid-template-columns:1fr/);
assert.match(template, /:focus-visible\{outline/);
assert.match(template, /class="skip" href="#top"/);
assert.doesNotMatch(template, /\sstyle="/, 'no inline style attributes (strict CSP)');
const metro = await readFile(new URL('metro.config.js', root), 'utf8');
assert.match(metro, /websiteRoute\(url\.pathname\)/, 'Metro dev server delegates to websiteRoute');
const temp = await mkdtemp(path.join(tmpdir(), 'qyveil-website-'));
let child;
try {
  await mkdir(path.join(temp, 'server/templates'), { recursive: true });
  for (const name of ['serve.js', 'website.js', 'website-security.js']) {
    await copyFile(new URL('server/' + name, root), path.join(temp, 'server', name));
  }
  await copyFile(new URL('server/templates/landing-page.html', root),
    path.join(temp, 'server/templates/landing-page.html'));
  const reserve = createServer();
  reserve.listen(0, '127.0.0.1'); await once(reserve, 'listening');
  const port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  child = spawn(process.execPath, [path.join(temp, 'server/serve.js')], {
    env: { ...process.env, PORT: String(port), BASE_PATH: '/q' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => { throw new Error('Website server exited before startup'); }),
  ]);
  for (const page of [...pages, 'tech', 'contact']) {
    const response = await fetch(`http://127.0.0.1:${port}/q/website/${page}?lang=en`,
      { headers: { 'expo-platform': 'ios' } });
    assert.equal(response.status, 200);
    const html = (await response.text()).split('<script>')[0];
    assert.ok(html.includes(`class="legal on" id="v-${page}"`));
    assert.ok(html.includes('href="/q/website/trust?lang=en"'));
    assert.ok(html.includes('<html lang="en">'));
  }
  for (const page of [...pages, 'tech', 'contact']) {
    const response = await fetch(`http://127.0.0.1:${port}/q/${page}`);
    assert.equal(response.status, 200);
    assert.ok((await response.text()).includes(`class="legal on" id="v-${page}"`));
  }
  assert.equal((await fetch(`http://127.0.0.1:${port}/q/ratchet`)).status, 404);
  assert.equal((await fetch(`http://127.0.0.1:${port}/q/website/not-a-page`)).status, 404);
} finally {
  if (child && child.exitCode === null) {
    const exited = once(child, 'exit'); child.kill(); await exited;
  }
  await rm(temp, { recursive: true, force: true });
}
console.log('PASS: DE/EN security/legal pages rendered without JavaScript, direct production paths, metadata, base prefixes, language links and private-route exclusion.');
