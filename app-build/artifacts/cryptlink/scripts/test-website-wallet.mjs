import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { renderWebsite, websiteRoute } = require('../server/website.js');
const { websiteHeaders } = require('../server/website-security.js');
const template = readFileSync(new URL('../server/templates/landing-page.html', import.meta.url), 'utf8');

for (const base of ['', '/website', '/q/website']) for (const lang of ['de', 'en']) {
  const html = renderWebsite(template, { page: 'wallet', base, lang });
  const markup = html.split('<script>')[0];
  const article = markup.match(/<article class="legal on" id="v-wallet"[\s\S]*?<\/article>/)?.[0];
  assert.ok(article, 'wallet route has its own active article without JavaScript');
  assert.ok(markup.includes('id="home" class="off"'));
  assert.ok(markup.includes(`<html lang="${lang}">`));
  assert.ok(markup.includes(`href="${base}/wallet?lang=${lang}"`));
  assert.ok(markup.includes(`<a href="${base}/wallet?lang=de">Deutsch</a>`));
  assert.ok(markup.includes(`<title>Wallet &amp; ${lang === 'de' ? 'Zahlungen' : 'Payments'} – Qyveil</title>`));
  for (const token of ['XLM', 'USDC', 'EURC', 'Mainnet', 'Testnet', 'PIN', 'Ed25519', 'Confidential Payments'])
    assert.ok(article.includes(token), `${lang}: ${token}`);
  for (const token of lang === 'de'
    ? ['Wallet erstellen', 'Wallet wiederherstellen', 'Trustline', 'Zahlungsanforderung', 'Zahlungsangebot', 'öffentlich', 'demnächst geplant']
    : ['Create wallet', 'Restore wallet', 'trustline', 'Payment request', 'Payment offer', 'public', 'planned soon'])
    assert.ok(article.includes(token), `${lang}: ${token}`);
  assert.doesNotMatch(article, /browser|quantum.proof|garantiert|guaranteed/i);
  if (lang === 'de') assert.doesNotMatch(article, /\b(?:du|dein|deine|deinem)\b/i);
  assert.ok(!html.includes('__WEBSITE_MEDIA__'));
  // Translation/navigation must not alter trusted inline script/style bytes.
  const originalPolicy = websiteHeaders(template)['Content-Security-Policy'];
  assert.equal(websiteHeaders(html)['Content-Security-Policy'], originalPolicy);
}
for (const path of ['/wallet', '/wallet/', '/website/wallet', '/website/wallet/'])
  assert.equal(websiteRoute(path)?.page, 'wallet');
for (const path of ['/wallet-extra', '/website/wallet/extra', '/website/../../wallet'])
  assert.equal(websiteRoute(path), null);
for (const lang of ['de', 'en']) {
  const home = renderWebsite(template, { page: '', base: '/website', lang }).split('<script>')[0].match(/<main[\s\S]*?<\/main>/)?.[0];
  assert.ok(home.includes('id="wallet-overview"') && !home.includes('id="latest"') && home.indexOf('id="wallet-overview"') < home.indexOf('id="trust-overview"'), 'payments appear before trust; release snapshot moved to Tech Center');
  assert.equal((home.match(/id="wallet-overview"/g) ?? []).length, 1, 'one merged payments section');
  assert.ok(home.includes(lang === 'de' ? 'Wenn Vertraulichkeit zählt' : 'When privacy matters'));
  assert.ok(home.includes(lang === 'de' ? 'Anfordern und empfangen' : 'Request and receive'));
  assert.ok(template.match(/<section id="latest"[\s\S]*?<\/section>/)[0].includes('data-t="latestWalletH"'), 'release highlights include Stellar payments');
  for (const name of ['navy-prepare-payment', 'sand-prepare-payment', 'navy-payment', 'sand-payment']) {
    assert.ok(home.includes(`src="/website/media/native-${name}-600.webp"`), 'payments use original Navy/Sand iPhone screenshots');
  }
  assert.doesNotMatch(home, /app-payment-(?:offer|request)/);
  assert.ok(!home.includes('id="pairing-visual"'), 'standalone pairing illustrations removed');
  assert.doesNotMatch(home, /src="[^"]*\/pairing-(?:de|en)\.webp"/);
  const rendered = renderWebsite(template, { page: 'tech', base: '/website', lang }).split('<script>')[0];
  assert.ok(rendered.includes(`href="/website/tech?lang=${lang}#tc-9-wallet"`) && rendered.includes(`id="tech-wallet"`), "payments have their own Tech Center section");
  const pq = rendered.match(/id="tech-pq-summary"[\s\S]*?id="tech-wallet"/)?.[0];
  assert.ok(pq, 'Tech Center has current PQ overview');
  assert.equal((pq.match(/scope="row"/g) ?? []).length, 12);
  assert.ok(pq.includes(lang === 'de' ? 'Teilweise' : 'Partial'));
  assert.ok(pq.includes(lang === 'de' ? 'Nein' : 'No'));
  for (const page of ['', 'tech', 'trust']) {
    const markup = renderWebsite(template, { page, base: '/website', lang }).split('<script>')[0];
    const section = page
      ? markup.match(new RegExp(`id="v-${page}"[\\s\\S]*?<\\/article>`))?.[0]
      : markup.match(/<main[\s\S]*?<\/main>/)?.[0];
    assert.ok(section?.includes(`href="/website/wallet?lang=${lang}"`), `${page || 'home'} links wallet`);
    assert.ok(section.includes('Confidential Payments'), `${page || 'home'} has roadmap disclosure`);
  }
}
console.log('PASS bilingual wallet SSR, routes, prefixed links, metadata, feature boundaries and CSP integrity.');
