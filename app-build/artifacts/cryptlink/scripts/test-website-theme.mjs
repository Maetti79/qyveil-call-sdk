// Navy/Sand website theme: default, persistence, blocked storage, ARIA/i18n,
// no-JS fallback, fixed logo allowlist and palette contrast. Executes the real
// inline theme controller in a VM with a minimal DOM.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const { renderWebsite } = require('../server/website.js');
const { serveWebsiteImage } = require('../server/website-images.js');
const html = await readFile(new URL('../server/templates/landing-page.html', import.meta.url), 'utf8');
const style = html.match(/<style>([\s\S]*?)<\/style>/)[1];
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
assert.equal([...html.matchAll(/<script>/g)].length, 1, 'single trusted script block');
assert.ok(script.indexOf('T.de.themeLabel') < script.indexOf("var lang='de'"), 'theme labels sit inside the translation prefix');
assert.ok(script.indexOf("var lang='de'") < script.indexOf('/*qv-theme*/'), 'theme code does not precede the translation boundary');

// Palettes match constants/colors.ts.
const colors = await readFile(new URL('../constants/colors.ts', import.meta.url), 'utf8');
const pick = (name, key) => colors.split(`const ${name}`)[1].match(new RegExp(`\\b${key}: '(#[0-9A-F]{6})'`))[1];
const root = style.match(/:root\{([^}]*)\}/)[1];
const sand = style.match(/html\[data-theme="sand"\]\{([^}]*)\}/)[1];
const v = (block, k) => block.match(new RegExp(`--${k}:(#[0-9A-Fa-f]{6})`))[1].toUpperCase();
for (const [block, theme] of [[root, 'navy'], [sand, 'sand']]) {
  for (const [css, ts] of [['bg', 'background'], ['fg', 'foreground'], ['pri', 'primary'], ['prifg', 'primaryForeground'],
    ['card', 'card'], ['sec', 'secondary'], ['mute', 'mutedForeground'], ['line', 'border'], ['rx', 'receive'],
    ['rxsurface', 'receiveSurface'], ['rxline', 'receiveBorder'], ['rxmute', 'receiveMuted'], ['sendsurface', 'sendSurface'], ['input', 'sendBorder']])
    assert.equal(v(block, css), pick(theme, ts), `${theme} --${css} matches app ${ts}`);
}
assert.doesNotMatch(style.replace(/\[(?:fill|stroke)="#[0-9A-F]{6}"\]/g, ""), /#000000|#5BFF45|rgba\(0,0,0|91,255,69/, 'no old black/neon styling');

// WCAG contrast for text roles on every surface they appear on.
const lum = hex => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map(x => x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
for (const [block, theme] of [[root, 'navy'], [sand, 'sand']]) {
  for (const fg of ['fg', 'mute', 'pri']) for (const bg of ['bg', 'card', 'sec', 'sendsurface'])
    assert.ok(ratio(v(block, fg), v(block, bg)) >= 4.5, `${theme} ${fg} on ${bg} readable`);
  for (const fg of ['fg', 'rx', 'rxmute']) assert.ok(ratio(v(block, fg), v(block, 'rxsurface')) >= 4.5, `${theme} ${fg} on rxsurface`);
  assert.ok(ratio(v(block, 'prifg'), v(block, 'pri')) >= 4.5, `${theme} primary button text`);
}

// No-JS: Navy default, switch hidden until script marks the theme.
for (const lang of ['de', 'en']) {
  const page = renderWebsite(html, { base: '/website', lang }).split('<script>')[0];
  assert.ok(!/<html[^>]*data-theme/.test(page), 'server render has no theme attribute: Navy via :root');
  assert.ok(page.includes('src="/website/media/logo-navy.webp"') && page.includes('src="/website/media/logo-sand.webp"'));
  assert.match(page, /<div class="theme" role="group" aria-label="[^"]+" data-t-aria="themeLabel">/);
  assert.match(page, /data-theme-choice="navy" aria-pressed="true"/);
}
assert.match(style, /\.theme\{display:none[^}]*\}html\[data-theme\] \.theme\{display:flex\}/);
for (const name of ['logo-navy.webp', 'logo-sand.webp']) {
  const res = { writeHead(s, h) { this.s = s; this.h = h; }, end(b) { this.b = b; } };
  assert.equal(serveWebsiteImage('/website/media/' + name, { method: 'GET' }, res), true);
  assert.equal(res.h['Content-Type'], 'image/webp');
  assert.ok(res.b.length < 8000, 'small optimized logo');
}
assert.equal(serveWebsiteImage('/website/media/..%2Fwebsite.js', { method: 'GET' }, {}), false);

// Execute the actual controller.
const prefix = script.slice(0, script.indexOf("var lang='de'")) + '\nthis.T=T;})();';
const ctx = {}; vm.runInNewContext(prefix, ctx);
for (const [lang, words] of [['de', ['Design', 'dunkles', 'helles']], ['en', ['Theme', 'dark', 'light']]]) {
  assert.equal(ctx.T[lang].themeLabel, words[0]);
  assert.ok(ctx.T[lang].themeNavy.startsWith('Navy') && ctx.T[lang].themeNavy.includes(words[1]));
  assert.ok(ctx.T[lang].themeSand.startsWith('Sand') && ctx.T[lang].themeSand.includes(words[2]));
}
const controller = script.slice(script.indexOf('/*qv-theme*/'), script.indexOf('/*qv-theme-end*/'));
function run(storage) {
  const attrs = {}, buttons = ['navy', 'sand'].map(choice => ({ a: { 'data-theme-choice': choice },
    getAttribute(k) { return this.a[k]; }, setAttribute(k, x) { this.a[k] = x; },
    addEventListener(e, fn) { this.click = fn; } }));
  const favicon = { a: { href: '/website/media/logo-navy.webp' }, getAttribute(k) { return this.a[k]; }, setAttribute(k, x) { this.a[k] = x; } };
  const meta = { ...favicon, a: { content: '#0B1F3B' } };
  const document = { documentElement: { setAttribute: (k, x) => { attrs[k] = x; } },
    querySelectorAll: q => (assert.equal(q, '[data-theme-choice]'), buttons),
    getElementById: id => id === 'favicon' ? favicon : null, querySelector: () => meta };
  vm.runInNewContext(controller, { document, localStorage: storage });
  return { attrs, buttons, favicon, meta };
}
const mem = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, x) => m.set(k, x), m }; };
let store = mem(), r = run(store);
assert.equal(r.attrs['data-theme'], 'navy', 'default Navy');
assert.equal(r.buttons[0].a['aria-pressed'], 'true'); assert.equal(r.buttons[1].a['aria-pressed'], 'false');
r.buttons[1].click();
assert.equal(r.attrs['data-theme'], 'sand'); assert.equal(store.m.get('qyveil-website-theme'), 'sand');
assert.equal(r.buttons[1].a['aria-pressed'], 'true'); assert.equal(r.buttons[0].a['aria-pressed'], 'false');
assert.equal(r.favicon.a.href, '/website/media/logo-sand.webp'); assert.equal(r.meta.a.content, '#F9F5EA');
r = run(store); assert.equal(r.attrs['data-theme'], 'sand', 'persisted across navigation');
store.m.set('qyveil-website-theme', 'neon'); assert.equal(run(store).attrs['data-theme'], 'navy', 'invalid value falls back to Navy');
const blocked = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('SecurityError'); } };
r = run(blocked); assert.equal(r.attrs['data-theme'], 'navy', 'blocked storage falls back to Navy');
r.buttons[1].click(); assert.equal(r.attrs['data-theme'], 'sand', 'switch still works when storage is blocked');
assert.notEqual('qyveil-website-theme', 'qyveil-lang');
// Language changes do not touch the theme.
const apply = script.slice(script.indexOf('function apply('), script.indexOf('var views='));
assert.doesNotMatch(apply, /data-theme|qvTheme/);
console.log('PASS: Navy default, Sand persistence, blocked storage, bilingual ARIA, no-JS fallback, logo allowlist and palette contrast.');
