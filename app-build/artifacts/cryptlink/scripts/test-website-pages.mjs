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
  const trust = renderWebsite(template, { page: 'trust', base: '/website', lang }).split('<script>')[0];
  const catalogue = trust.match(/<section id="audit-versions"[\s\S]*?<\/section>/)?.[0];
  assert.ok(catalogue, `${lang}: versioned review history must render without JavaScript`);
  assert.equal((catalogue.match(/<th scope="row">/g) || []).length, 3);
  for (const suffix of ['101', '102', '103']) {
    assert.ok(catalogue.includes(`href="/website/trust?lang=${lang}#audit-version-${suffix}"`));
    assert.ok(catalogue.includes(`id="audit-version-${suffix}"`));
  }
  for (const source of ['QYVEIL-1.0.1-2026-10-05', 'AUDIT-REFRESH-2026-10-21.md',
    'reports/qyveil-1.0.3/AUDIT-2026-10-28.md', '1.02 (8)', '1.02 (9)']) {
    assert.ok(catalogue.includes(source), `${lang}: source attribution ${source}`);
  }
  assert.ok(catalogue.includes(lang === 'de' ? 'Differenzprüfung' : 'delta review'));
  for (const label of lang === 'de'
    ? ['Fortlaufende KI-Code- und Konzept-Audits', 'Wiederkehrende Sicherheits- und Abhängigkeitsprüfungen',
       'Release-Candidate-Audits', 'Deep Security Scans mit Replit Security Agent',
       'Anbieterbeschreibung', 'keine Zertifizierung von Qyveil', 'nicht ständig laufende Scans']
    : ['Continuous AI code and concept audits', 'Recurring security and dependency scans',
       'Release candidate audits', 'Deep Security Scans with Replit Security Agent',
       'provider’s description', 'not a certification of Qyveil', 'not permanently running scans']) {
    assert.ok(catalogue.includes(label), `${lang}: review process and claim boundary ${label}`);
  }
  assert.ok(catalogue.includes(lang === 'de'
    ? 'Replit beschreibt diese Methodik als „pen-test-grade“'
    : 'Replit describes its methodology as “pen-test-grade”'),
  'Attribute the provider’s actual scan terminology rather than claiming a project certification');
  assert.ok(catalogue.includes('https://docs.replit.com/features/security/agent-security-scans'));
  assert.ok(catalogue.includes(lang === 'de'
    ? 'Ein automatischer Deployment-Check belegt nicht automatisch einen zusätzlichen Deep Scan'
    : 'An automatic deployment check does not itself establish an additional Deep Scan'));
  assert.ok(catalogue.includes(lang === 'de' ? 'Buildzuordnung offen' : 'build attribution open'));
  assert.ok(catalogue.includes(lang === 'de' ? 'keine uneingeschränkte' : 'no unrestricted'));
  assert.ok(catalogue.includes(lang === 'de' ? 'Privates Repository' : 'Private repository'));
  assert.ok(catalogue.includes('blob/a515bd9d28ba927c011c6a3b33b4a75290281afe/docs/audits/2026-10-28-call-sdk-39fa945.md'));
  assert.ok(catalogue.includes(lang === 'de' ? 'App-Zuordnung offen' : 'app attribution open'));
  assert.ok(catalogue.includes('tabindex="0"'), 'Overflow table is keyboard-accessible');
  const home = renderWebsite(template, { base: '/website', lang }).split('<script>')[0];
  assert.ok(home.includes(lang === 'de'
    ? 'Qyveil wird ausschließlich für das iPhone veröffentlicht.'
    : 'Qyveil will be released exclusively for iPhone.'),
  'Product releases are iPhone-only, not merely the first release');
  assert.ok(home.includes('<small class="brand-pronunciation">/kwɪˈveɪl/</small>'),
    'Website brand has the exact requested pronunciation in both languages');
  const techPage = renderWebsite(template, { page: 'tech', base: '/website', lang }).split('<script>')[0];
  const homeMain = home.slice(home.indexOf('<main id="home"'), home.indexOf('</main>'));
  assert.ok(homeMain.includes(lang === 'de' ? 'Release-Candidate-Audits' : 'release candidate audits'),
    'The onepager links its review-process summary to the Trust Center');
  for (const text of lang === 'de'
    ? ['Privat koppeln.', 'Vertraulich kommunizieren.', 'Für sensible Informationen.',
       'Für einen kleinen, vertrauten Kreis.', 'Schlüssel- und Schutzinformationen',
       'Speicherplatz und Bandbreite', 'Privat bleiben soll einfach sein.',
       'So funktioniert Ihre private Verbindung.']
    : ['Pair in private.', 'Communicate in confidence.', 'For sensitive information.',
       'For a small circle of people you trust.', 'Additional key and protection data',
       'storage and bandwidth', 'Staying private should feel simple.',
       'How your private connection works.'])
    assert.ok(homeMain.includes(text), `${lang}: editorial positioning missing: ${text}`);
  assert.ok(!homeMain.includes('id="latest"'), 'release snapshot no longer on the homepage');
  const latest = techPage.slice(techPage.indexOf('<section id="latest"'),
    techPage.indexOf('</details>', techPage.indexOf('<section id="latest"')));
  assert.ok(techPage.indexOf('id="tc-10-deps"') < techPage.indexOf('<section id="latest"') && latest.length > 200, 'release snapshot archived in Tech Center section 10');
  assert.ok(latest.includes('1.0.3'), 'Confirmed version appears in the release snapshot');
  assert.ok(home.includes(`href="/website/tech?lang=${lang}#latest"`) || !home.includes('#latest'), 'old #latest anchors resolve to the Tech Center');
  for (const text of lang === 'de'
    ? ['Sprachnachrichten direkt anhören', 'zehn Sekunden', 'Lupe', 'zwei Fingern',
       'standardmäßig aus', 'IP-Adresse', 'Geschlossene Nachrichten laden keine Karten', 'CallKit']
    : ['Listen right in the conversation', 'ten seconds', 'magnifier', 'pinch to zoom',
       'off by default', 'IP address', 'Closed messages do not load maps', 'CallKit'])
    assert.ok(latest.includes(text), `${lang}: current feature missing: ${text}`);
  assert.ok(latest.includes(`/website/privacy?lang=${lang}`), 'Map privacy is linked from the release snapshot');
  const privacy = renderWebsite(template, { page: 'privacy', base: '/website', lang }).split('<script>')[0];
  assert.ok(privacy.includes(lang === 'de' ? 'bereits an Apple' : 'already sent to Apple'),
    'Turning maps off cannot retract earlier provider requests');
  assert.doesNotMatch(home, /<iframe[^>]*maps|<script[^>]*maps|<img[^>]*maps\\.apple/i,
    'Website describes opt-in native maps without embedding a map provider');
  assert.doesNotMatch(techPage, /Nur im Vordergrund bei entsperrtem iPhone|Foreground on an unlocked iPhone only/,
    'Current call feature documentation no longer claims foreground-only calls');
  assert.ok(!homeMain.includes('id="pairing-visual"'), 'standalone pairing artwork removed');
  const personalKeys = homeMain.slice(homeMain.indexOf('id="personal-key-exchange"'),
    homeMain.indexOf('id="situations"'));
  assert.ok(personalKeys.includes('id="personal-key-heading"'),
    'Personal key exchange is prominent immediately after the hero');
  for (const text of lang === 'de'
    ? ['Ihre Verbindung beginnt persönlich.', 'Kein Qyveil-Dienst', 'Ihre privaten Schlüssel bleiben', 'Starke Verschlüsselung ersetzt keine Identitätsprüfung.']
    : ['Your connection starts in person.', 'No Qyveil service', 'Your private keys remain', 'Strong encryption does not replace identity verification.'])
    assert.ok(personalKeys.includes(text), `Missing ${lang} pairing foundation: ${text}`);
  assert.ok(techPage.includes(lang === 'de' ? 'Öffentliche Schlüsseldaten sind nicht geheim' : 'Public key data is not secret'),
    'Public key exchange is distinguished from private keys');
  assert.ok(techPage.includes(lang === 'de' ? 'Metadaten sehen' : 'observe metadata'),
    'No key intermediary must not imply infrastructure-free delivery');
  assert.ok(personalKeys.includes(lang === 'de'
    ? 'Jede weitere Kommunikation baut auf dieser verifizierten Kopplung auf'
    : 'All subsequent communication builds on this verified pairing'));
  for (const text of lang === 'de'
    ? ['nicht in der Push-Mitteilung', 'QR-Code und Audio-Encoding', 'leitet TURN']
    : ['not inside the push notification', 'QR codes and audio encoding', 'TURN relays'])
    assert.ok(techPage.includes(text), `${lang}: notification, small-data and relay roles stay clear`);
  for (const text of lang === 'de'
    ? ['Kleine Nachrichten teilen', 'E-Mail, WhatsApp, Telegram, Slack', 'nicht beide iPhones gleichzeitig verbunden']
    : ['Share small messages', 'email, WhatsApp, Telegram, Slack', 'do not need to be connected at the same time'])
    assert.ok(techPage.includes(text), `${lang}: small-message sharing is separate from peer setup`);
  for (const text of lang === 'de'
    ? ['möglichst wenige Datenspuren', 'beteiligte Konten', 'das adressierte Gerät', 'kein Versprechen völliger Spurenlosigkeit']
    : ['as few data traces as possible', 'accounts involved', 'the addressed device', 'not a promise of leaving none'])
    assert.ok((homeMain + techPage).includes(text), `${lang}: minimal-trace story retains metadata boundaries`);
  for (const text of lang === 'de'
    ? ['Push-Token', 'technische Sitzungskennungen', 'Audio-/Videotyp', 'keine Garantie']
    : ['push token', 'technical session identifiers', 'audio/video type', 'does not guarantee'])
    assert.ok(techPage.includes(text), `${lang}: actual APNs metadata is disclosed: ${text}`);
  for (const imageLang of ['de', 'en']) {
    assert.ok(!homeMain.includes(`src="/website/media/pairing-${imageLang}.webp"`), 'standalone pairing illustrations are no longer shown');
  }
  assert.doesNotMatch(homeMain, /__WEBSITE_MEDIA__/);
  assert.match(template, /html\[lang="de"\] \.pairing-art-en,html\[lang="en"\] \.pairing-art-de\{display:none\}/);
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
  assert.ok(architecture.includes(lang === 'de' ? 'iPhone-Qualifikation offen' : 'iPhone qualification open'));
  assert.doesNotMatch(homeMain, /Phone-2-Phone|Phone-to-Phone|\bTräger\b/,
    'public transport terminology is consistent');
  if (lang === 'de') assert.doesNotMatch(home + techPage, /\b(?:Du|du|Dein|dein|Deines|deines)\b/,
    'German copy uses the formal address throughout');
  // The requested feature matrix now belongs on the homepage too. Detailed
  // diagrams and the ciphertext animation remain in the Tech Center.
  const must = lang === 'de' ? ['Privat koppeln.', 'Privat bleiben soll einfach sein.', 'Kontakt verbinden', 'Nachricht schreiben', 'Übertragungsweg wählen', 'Empfangen und lesen', 'in der Testphase', 'Zur Veröffentlichung informieren lassen', 'Identität persönlich prüfen', 'Post-Quantum-Schutz', 'Verschlüsselter Speicher auf Ihrem iPhone']
    : ['Pair in private.', 'Staying private should feel simple.', 'Pair in person', 'Write a message', 'Choose how to send', 'Receive and read', 'in testing', 'Ask about the release', 'Personally verified contacts', 'Post-quantum protection', 'Locally encrypted storage'];
  for (const text of must) assert.ok(homeMain.includes(text), `Homepage story missing ${lang}: ${text}`);
  for (const text of lang === 'de' ? ['Vor Ort', 'Aus der Ferne', 'Ohne Internet', 'Kein Nachrichtenpostfach'] : ['Together', 'Remote', 'Without internet', 'No Qyveil mailbox'])
    assert.ok(techPage.includes(text), `Transport ways moved to the Tech Center ${lang}: ${text}`);
  assert.ok(homeMain.indexOf('id="situations"') < homeMain.indexOf('id="problem"') && homeMain.indexOf('id="problem"') < homeMain.indexOf('id="solution"') && homeMain.indexOf('id="solution"') < homeMain.indexOf('id="experience"') && homeMain.indexOf('id="experience"') < homeMain.indexOf('id="trust-overview"') && homeMain.indexOf('id="trust-overview"') < homeMain.indexOf('class="cta"'), 'narrative order');
  assert.doesNotMatch(homeMain, /id="dm"|architecture-details|class="fc |qv1:/,
    'large diagrams and ciphertext demos remain separate from the homepage');
  // New brief: the full algorithm table moved off the concise landing page.
  assert.doesNotMatch(homeMain, /<table class="ft">/, 'algorithm table lives in the Tech Center only');
  for (const section of [techPage.split('id="v-tech"')[1].split('</article>')[0]]) {
    const matrix = section.match(/<table class="ft">[\s\S]*?<\/table>/)?.[0];
    assert.ok(matrix, `${lang}: requested feature matrix must render without JS`);
    assert.ok(matrix.includes('<caption>') && matrix.includes('scope="col"') &&
      matrix.includes('scope="row"'), 'accessible caption, column and row headers');
    assert.equal((matrix.match(/scope="row"/g) ?? []).length, 8, 'seven content/call types and payments');
    assert.ok(matrix.includes('Ed25519') && matrix.includes('Stellar'), 'payments disclose the separate public blockchain boundary');
    for (const token of ['ChaCha20-Poly1305', 'AES-256-GCM', '256', 'OpenMLS',
      'HKDF', 'RFC 9420']) assert.ok(section.includes(token), `Matrix detail ${token}`);
    assert.match(section, /LiveKit[- ]WebRTC/, 'native call SDK identified');
    for (const bytes of ['1184', '1312', '32']) assert.ok(section.includes(bytes), `Key encoding size ${bytes}`);
    assert.ok(section.includes(lang === 'de' ? 'Mittel' : 'Medium'));
    assert.ok((lang === 'de' ? /Einmal-Dateien/ : /one-time files/i).test(section),
      'one-time generic file limitation is not hidden');
  }
  assert.doesNotMatch(homeMain, /Kontakte?\b[^<.]{0,40}\b(acht|8)\b|\b(eight|8)\b[^<.]{0,30}contacts/i, 'no eight-contact maximum on the website');
  assert.doesNotMatch(home + techPage, /\b(?:acht|eight|8)\b[^<.]{0,24}(?:Kontakte|contacts)|(?:maximal|höchstens|at most|up to)[^<.]{0,24}(?:Kontakte|contacts)/i);
  assert.ok(homeMain.includes('mailto:dennismittmann79@googlemail.com?subject=Qyveil%20Ver'), 'CTA uses real release-inquiry email');
  assert.doesNotMatch(homeMain, /Warteliste|waitlist|apps\.apple\.com|App Store (?:herunterladen|download)|Jetzt laden/i, 'no fake waitlist or store URL');
  assert.doesNotMatch(home + techPage, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u, 'no emoji');
  for (const t of [homeMain, techPage]) {
    // Outbound report links are navigation, not resources loaded by the page.
    const withoutOutboundLinks = t.replace(/(<a\b[^>]*\bhref=)(["'])https?:\/\/[^"']*\2/g, '$1$2$2')
      .replace(/<link rel="canonical" href="https:\/\/qyveil\.com\/[^"]*">/, '');
    assert.doesNotMatch(withoutOutboundLinks, /<script\b[^>]*\bsrc=|https?:\/\/(?!www\.w3\.org)/, 'no external resources');
  }
  // Tech Center
  for (const id of ['tech-pairing', 'tech-keys', 'tech-content', 'tech-transport', 'tech-storage', 'tech-infra', 'how', 'quantum', 'pin', 'honest', 'dm', 'architecture-details'])
    assert.ok(techPage.includes(`id="${id}"`), `Tech Center anchor ${id}`);
  const techBody = techPage.split('id="v-tech"')[1].split('</article>')[0];
  assert.ok(techBody.indexOf('class="plain"') < techBody.indexOf('class="deep"'), 'plain language precedes details');
  for (const token of ['ChaCha20-Poly1305', 'AES-256-GCM', 'ML-KEM-768', 'ML-DSA-44', 'X-Wing', 'STUN', 'TURN', '128'])
    assert.ok(techBody.includes(token), `Tech token ${token}`);
  assert.match(techBody, lang === 'de' ? /MLS-Suite verwendet[^<]*ChaCha20-Poly1305[^<]*Die lokale Speicherung ist davon getrennt und nutzt AES-256-GCM/ : /MLS suite uses[^<]*ChaCha20-Poly1305[^<]*Local storage is separate and uses AES-256-GCM/, 'MLS vs local storage ciphers');
  assert.ok(techBody.includes(lang === 'de' ? 'Standardisiert:' : 'Standardized:') && techBody.includes(lang === 'de' ? 'Als Entwurf integriert:' : 'Integrated as a draft:'));
  assert.ok(techBody.includes(lang === 'de' ? 'Kein Qyveil-Nachrichtenpostfach' : 'no Qyveil message mailbox') &&
    techBody.includes(lang === 'de' ? 'Metadaten' : 'metadata'));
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
    for (const id of ['GHSA-w74x-v6f9-j3xg', 'GHSA-333x-w4r6-6crp', 'GHSA-wjr9-j795-jxcr', 'GHSA-xhq7-xmqj-769h']) {
      assert.ok(body.includes(id), 'All four URL advisories must be server-rendered in both languages');
    }
    assert.ok(body.includes('fast-uri 3.1.9'));
    assert.ok(body.includes(lang === 'de' ? '11 Einträge / 8 verschiedene IDs' : '11 entries / 8 distinct IDs'));
    assert.ok(body.includes(lang === 'de' ? 'Normalisierung allein ist keine Freigabeprüfung' : 'normalization alone is not an allowlist check'));
    assert.ok(body.includes(lang === 'de' ? 'Ajv verwendet den Suffix-Modus nicht' : 'Ajv does not use suffix mode'));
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
    for (const h of lang === 'de' ? ['Website-Besuch und Hosting', 'Lokale App-Daten', 'Push-Mitteilungen', 'Registrierung und Signalisierung', 'STUN/TURN', 'Wallet, Netzwerkanbieter', 'Support-Korrespondenz', 'Speicherdauer, Löschung'] : ['Website visits and hosting', 'Local app data', 'Push notifications', 'Registration and signalling', 'STUN/TURN', 'Wallet, network providers', 'Support correspondence', 'Retention, deletion']) assert.ok(body.includes(h), `privacy category ${h}`);
    assert.ok(body.includes('Hückelhoven') && body.includes('Art. 15'), 'operator identity and rights preserved');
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
  for (const name of ['serve.js', 'website.js', 'website-security.js', 'website-images.js']) {
    await copyFile(new URL('server/' + name, root), path.join(temp, 'server', name));
  }
  await copyFile(new URL('server/templates/landing-page.html', root),
    path.join(temp, 'server/templates/landing-page.html'));
  await mkdir(path.join(temp, 'server/assets'), { recursive: true });
  for (const name of ['hero-demo.mp4', 'hero-video-poster.webp', 'logo-navy.webp', 'logo-sand.webp']) {
    await copyFile(new URL(`server/assets/${name}`, root),
      path.join(temp, `server/assets/${name}`));
  }
  for (const name of ['transport-push-stun', 'transport-local']) {
    await copyFile(new URL(`server/assets/${name}.svg`, root),
      path.join(temp, `server/assets/${name}.svg`));
  }
  for (const name of ['app-sand-contacts', ...require('../server/website-images.js').NATIVE_SCREENSHOTS.flatMap(n => [`native-${n}-600`, `native-${n}-900`])]) {
    await copyFile(new URL(`server/assets/${name}.webp`, root),
      path.join(temp, `server/assets/${name}.webp`));
  }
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
  for (const base of ['/q', '/q/website']) for (const lang of ['de', 'en']) {
    const assetUrl = `http://127.0.0.1:${port}${base}/media/native-${lang === 'de' ? 'navy' : 'sand'}-nearby-600.webp`;
    const image = await fetch(assetUrl);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/webp');
    const bytes = Buffer.from(await image.arrayBuffer());
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
    const head = await fetch(assetUrl, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal((await head.arrayBuffer()).byteLength, 0);
  }
  for (const page of [...pages, 'tech', 'contact', 'wallet']) {
    const response = await fetch(`http://127.0.0.1:${port}/q/website/${page}?lang=en`,
      { headers: { 'expo-platform': 'ios' } });
    assert.equal(response.status, 200);
    const html = (await response.text()).split('<script>')[0];
    assert.ok(html.includes(`class="legal on" id="v-${page}"`));
    assert.ok(html.includes('href="/q/website/trust?lang=en"'));
    assert.ok(html.includes('<html lang="en">'));
  }
  for (const page of [...pages, 'tech', 'contact', 'wallet']) {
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
for (const lang of ['de', 'en']) {
  const tr = renderWebsite(template, { page: 'trust', base: '', lang }).split('<script>')[0];
  for (const id of ['trust-status', 'trust-register', 'trust-limitations', 'trust-devices', 'trust-remediation', 'trust-source', 'trust-roadmap', 'trust-reporting', 'trust-archive']) assert.ok(tr.includes(`id="${id}"`), `Trust section ${id}`);
  assert.ok(tr.indexOf('id="trust-archive"') < tr.indexOf('class="deep tr-arch"'), 'old snapshots live in the archive');
  assert.ok(tr.includes('153e815b47f79d0980f8eca30a7d08288bc343dd'));
  const tc = renderWebsite(template, { page: 'tech', base: '', lang }).split('<script>')[0];
  for (let n = 1; n <= 10; n++) assert.match(tc, new RegExp(`<section class="tc-sec" id="tc-${n}-`), `Tech section ${n}`);
  assert.ok(tc.indexOf('id="tc-7-transport"') < tc.indexOf('id="ways"') && tc.includes('class="pull-flow"'), 'diagrams and pull flow under transport');
  assert.equal((tc.match(/data-t-html="ftBlock"|id="tech-algorithms"/g) || []).length, 1, 'feature table not duplicated');
}
console.log('PASS: DE/EN security/legal pages rendered without JavaScript, direct production paths, metadata, base prefixes, language links and private-route exclusion.');

// Restructure brief: navigation, How to / FAQ route, deep anchors, canonical.
{
  const { renderWebsite: render, websiteRoute: route } = createRequire(import.meta.url)('../server/website.js');
  const tpl = await readFile(new URL('../server/templates/landing-page.html', import.meta.url), 'utf8');
  for (const path of ['/how-to', '/website/how-to', '/how-to/']) assert.ok(route(path)?.page === 'how-to', `route ${path}`);
  for (const path of ['/wallet', '/tech', '/trust', '/contact', '/privacy', '/terms', '/support', '/imprint']) assert.ok(route(path), `legacy route ${path}`);
  for (const lang of ['de', 'en']) {
    const page = render(tpl, { page: 'how-to', base: '', lang });
    const html = page.split('<script>')[0];
    assert.match(html, /class="legal on" id="v-how-to"/);
    assert.match(html, /id="home" class="off"/);
    assert.ok(html.includes(`<link rel="canonical" href="https://qyveil.com/how-to${lang === 'en' ? '?lang=en' : ''}">`));
    assert.match(html, new RegExp(`<title>${lang === 'de' ? 'Anleitung &amp; FAQ' : 'How to &amp; FAQ'} – Qyveil</title>`));
    for (const id of ['howto-start', 'howto-pairing', 'howto-transfer', 'howto-messages', 'howto-wallet', 'howto-calls', 'howto-settings', 'howto-faq',
      'ht-pair-rv', 'ht-tx-pull', 'ht-notopen', 'ht-notsend', 'ht-s-panic', 'ht-w-offer', 'faq-report'])
      assert.ok(html.includes(`id="${id}"`), `${lang}: how-to anchor ${id}`);
    assert.equal((html.match(/<details class="deep ht" id="ht-/g) ?? []).length, 53, "every feature topic present");
    assert.ok(html.includes(lang === 'de' ? 'alle 5 Minuten' : 'every 5 minutes'), 'exact Pull interval');
    assert.ok(html.includes(lang === 'de' ? 'keine kryptografische Zeitsperre' : 'no cryptographic time lock'));
    assert.ok(html.includes(lang === 'de' ? 'laufen nach 5 Minuten ab' : 'expire after 5 minutes'), 'offer expiry');
    assert.ok(html.includes('8–20'), 'password length');
    assert.doesNotMatch(html, /__WEBSITE_MEDIA__/);
    assert.ok(html.includes('src="/media/native-navy-contacts-600.webp"') && html.includes('src="/media/app-sand-contacts.webp"') && html.includes('native-navy-call-600.webp') && html.includes('native-sand-pairing-qr-600.webp'), 'Navy/Sand guide screenshots');
    // Main navigation order and footer.
    const nav = html.match(/<nav id="nav"[\s\S]*?<\/nav>/)[0];
    const order = ['?lang=' + lang + '#top', '/how-to?', '/tech?', '/trust?', '/contact?'].map(x => nav.indexOf(x));
    assert.ok(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1])), `${lang}: main navigation order`);
    const foot = html.match(/<footer>[\s\S]*?<\/footer>/)[0];
    for (const x of ['/contact?', '/privacy?', '/terms?', '/contact?lang=' + lang + '#contact-security', 'github.com/Maetti79/qyveil-call-sdk'])
      assert.ok(foot.includes(x), `${lang}: footer ${x}`);
    // Deep links from guide topics stay on the how-to route.
    assert.ok(html.includes(`href="/how-to?lang=${lang}#ht-pair-rv"`));
    // Language links persist.
    assert.ok(html.includes(`<a href="/how-to?lang=en">English</a>`));
  }
  // Moved homepage anchors resolve to their new pages.
  const home = render(tpl, { page: '', base: '', lang: 'de' }).split('<script>')[0];
  assert.ok(home.includes('href="/how-to?lang=de#howto-wallet"'));
  assert.ok(home.includes('<link rel="canonical" href="https://qyveil.com/">'));
  const tech = render(tpl, { page: 'tech', base: '', lang: 'de' }).split('<script>')[0];
  const article = tech.split('id="v-tech"')[1].split('</article>')[0];
  for (const x of ['transport-push-stun.svg', 'transport-local.svg', 'id="ways"', 'id="features"', 'TURN-Relay'])
    assert.ok(article.includes(x), `Tech Center keeps ${x}`);
  const trust = render(tpl, { page: 'trust', base: '', lang: 'en' }).split('<script>')[0];
  assert.equal((trust.match(/id="trust-current"/g) ?? []).length, 1, 'one current summary');
  assert.ok(trust.includes('no independent specialist assessment'));
  console.log('PASS: How to / FAQ route, six-part topics, navigation/footer order, deep anchors, canonical, moved diagrams and single Trust summary.');
}
