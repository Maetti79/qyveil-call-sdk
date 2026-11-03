import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const fs = require('node:fs');
const { serveWebsiteImage } = require('../server/website-images.js');
const { renderWebsite } = require('../server/website.js');
const { NATIVE_SCREENSHOTS } = require('../server/website-images.js');

function response() {
  return {
    status: null, headers: null, body: null, ended: false,
    writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(body) { this.body = body; this.ended = true; },
  };
}

test('transport SVG diagrams are served with correct MIME and localized descriptions', () => {
  const template = fs.readFileSync(new URL('../server/templates/landing-page.html', import.meta.url), 'utf8');
  for (const base of ['', '/website']) for (const name of ['transport-push-stun', 'transport-local']) {
    const get = response();
    assert.equal(serveWebsiteImage(`${base}/media/${name}.svg`, { method: 'GET' }, get), true);
    assert.equal(get.headers['Content-Type'], 'image/svg+xml');
    assert.match(get.body.toString(), /^<svg/);
    assert.doesNotMatch(get.body.toString(), /<script|<foreignObject|\bonload=|href=["']https?:/i);
    const head = response();
    serveWebsiteImage(`${base}/media/${name}.svg`, { method: 'HEAD' }, head);
    assert.deepEqual(head.headers, get.headers);
    assert.equal(head.body, undefined);
    for (const lang of ['de', 'en']) {
      const html = renderWebsite(template, { base, lang }).split('<script>')[0];
      assert.ok(html.includes(`src="${base}/media/${name}.svg"`));
      for (const key of ['transportPushCap', 'transportLocalCap', 'transportZoom']) {
        assert.match(html, new RegExp(`data-t="${key}">[^<]+<`));
      }
      assert.match(html, /TURN/);
    }
  }
});

test('hero video is compact, seekable and supports Safari byte ranges', () => {
  const full = response();
  assert.equal(serveWebsiteImage('/website/media/hero-demo.mp4', { method: 'GET' }, full), true);
  assert.equal(full.headers['Content-Type'], 'video/mp4');
  assert.ok(full.body.length < 1_000_000);
  assert.equal(full.body.toString('ascii', 4, 8), 'ftyp');
  for (const [range, start, end] of [
    ['bytes=0-1', 0, 1], ['bytes=100-', 100, full.body.length - 1],
    ['bytes=-20', full.body.length - 20, full.body.length - 1],
  ]) {
    const part = response();
    serveWebsiteImage('/media/hero-demo.mp4', { method: 'GET', headers: { range } }, part);
    assert.equal(part.status, 206);
    assert.equal(part.headers['Content-Range'], `bytes ${start}-${end}/${full.body.length}`);
    assert.deepEqual(part.body, full.body.subarray(start, end + 1));
  }
  for (const range of ['bytes=9999999-', 'bytes=3-1', 'bytes=-0', 'bytes=', 'bytes=0-1,3-4']) {
    const bad = response();
    serveWebsiteImage('/media/hero-demo.mp4', { method: 'GET', headers: { range } }, bad);
    assert.equal(bad.status, 416);
    assert.equal(bad.body, undefined);
  }
  const head = response();
  serveWebsiteImage('/media/hero-demo.mp4', { method: 'HEAD' }, head);
  assert.equal(head.status, 200);
  assert.equal(head.headers['Content-Length'], full.body.length);
  assert.equal(head.body, undefined);
});

test('hero autoplays muted unless reduced motion is requested, and respects manual pause, visibility and legal pages', () => {
  const template = fs.readFileSync(new URL('../server/templates/landing-page.html', import.meta.url), 'utf8');
  const player = template.match(/\(function\(\)\{\nvar video=document\.getElementById\('hero-video'\)[\s\S]*?\n\}\)\(\);/)?.[0];
  assert.ok(player);
  for (const reduced of [false, true]) {
    const handlers = {}, videoHandlers = {};
    let visibleCallback, off = false;
    const video = {
      paused: true,
      addEventListener(name, handler) { videoHandlers[name] = handler; },
      play() { this.paused = false; videoHandlers.play?.(); return Promise.resolve(); },
      pause() { this.paused = true; videoHandlers.pause?.(); },
    };
    const button = { addEventListener(name, handler) { handlers.click = handler; } };
    const document = {
      hidden: false,
      getElementById(id) { return id === 'hero-video' ? video : id === 'home'
        ? { classList: { contains() { return off; } } } : button; },
      addEventListener(name, handler) { handlers[name] = handler; },
    };
    const window = {
      matchMedia() { return { matches: reduced, addEventListener() {} }; },
      addEventListener(name, handler) { handlers[name] = handler; },
      IntersectionObserver: true,
    };
    vm.runInNewContext(player, {
      document, window, lang: 'de', T: { de: { heroVideoPlay: 'Play', heroVideoPause: 'Pause' } },
      IntersectionObserver: class { constructor(cb) { visibleCallback = cb; } observe() {} },
    });
    visibleCallback([{ isIntersecting: true }]);
    if (reduced) {
      assert.equal(video.paused, true, 'Reduced motion: the hero waits for an explicit Play');
      assert.equal(video.autoplay, false);
      handlers.click();
      assert.equal(video.paused, false, 'Play control starts the video');
    } else {
      assert.equal(video.paused, false, 'Visible hero starts automatically (muted)');
      assert.equal(video.autoplay, true);
    }
    handlers.click();
    assert.equal(video.paused, true);
    window.qvHeroSync();
    assert.equal(video.paused, true, 'Manual pause persists');
    handlers.click();
    document.hidden = true; handlers.visibilitychange();
    assert.equal(video.paused, true);
    document.hidden = false; handlers.visibilitychange();
    assert.equal(video.paused, false);
    off = true; handlers.hashchange();
    assert.equal(video.paused, true);
    off = false; handlers.hashchange();
    assert.equal(video.paused, false);
    assert.equal(video.muted, true);
    assert.equal(video.controls, false);
  }
});

test('fixed artwork GET and HEAD are served without per-request filesystem reads', () => {
  const read = fs.readFileSync;
  fs.readFileSync = () => { throw new Error('Unexpected request-time disk read'); };
  try {
    for (const prefix of ['', '/website']) for (const name of [
      'app-sand-contacts', 'native-sand-login-600', 'native-navy-call-900',
      'native-navy-wallet-600', 'native-sand-nearby-900',
    ]) {
      const url = `${prefix}/media/${name}.webp`;
      const get = response();
      assert.equal(serveWebsiteImage(url, { method: 'GET' }, get), true);
      assert.equal(get.status, 200);
      assert.equal(get.headers['Content-Type'], 'image/webp');
      assert.equal(get.headers['X-Content-Type-Options'], 'nosniff');
      assert.equal(get.headers['Content-Length'], get.body.length);
      assert.equal(get.body.toString('ascii', 0, 4), 'RIFF');
      assert.equal(get.body.toString('ascii', 8, 12), 'WEBP');
      const head = response();
      assert.equal(serveWebsiteImage(url, { method: 'HEAD' }, head), true);
      assert.equal(head.status, 200);
      assert.deepEqual(head.headers, get.headers);
      assert.equal(head.body, undefined);
      assert.ok(head.ended);
    }
  } finally {
    fs.readFileSync = read;
  }
});

function webpSize(b) {
  const fourcc = b.toString('ascii', 12, 16);
  if (fourcc === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  if (fourcc === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
  const v = b.readUInt32LE(21); return [1 + (v & 0x3fff), 1 + ((v >> 14) & 0x3fff)];
}

test('original iPhone screenshots: fixed allowlist, optimized 600/900 assets, srcset and English-UI captions', () => {
  const template = fs.readFileSync(new URL('../server/templates/landing-page.html', import.meta.url), 'utf8');
  assert.equal(NATIVE_SCREENSHOTS.length, 24);
  let total = 0;
  for (const name of NATIVE_SCREENSHOTS) for (const [width, height] of [[600, 1304], [900, 1957]]) {
    const res = response();
    assert.equal(serveWebsiteImage(`/media/native-${name}-${width}.webp`, { method: 'GET' }, res), true);
    assert.equal(res.headers['Content-Type'], 'image/webp');
    assert.deepEqual(webpSize(res.body), [width, height], name);
    assert.ok(res.body.length < (width === 600 ? 40_000 : 70_000), `${name} optimized`);
    assert.ok(!res.body.includes('Exif') && !res.body.includes('XMP '), 'metadata stripped');
    if (width === 600) total += res.body.length;
    assert.ok(template.includes(`native-${name}-600.webp`), `${name} referenced`);
  }
  assert.ok(total < 600_000);
  for (const bad of ['native-navy-options-600.webp', 'native-navy-receive-600.webp', 'native-sand-receive-600.webp', 'native-sand-login-1206.webp', 'IMG_0537.PNG', 'IMG_0523.PNG']) {
    assert.equal(serveWebsiteImage(`/media/${bad}`, { method: 'GET' }, response()), false, bad);
  }
  assert.ok(!fs.readdirSync(new URL('../server/assets/', import.meta.url)).some(f => /\.png$|IMG_/i.test(f)), 'no raw originals deployed');
  for (const lang of ['de', 'en']) for (const page of ['', 'tech', 'how-to']) for (const base of ['', '/website']) {
    const html = renderWebsite(template, { page, base, lang });
    assert.doesNotMatch(html, /IMG_0\d{3}|0_Archiv|native-navy-options|native-[a-z]+-you-start/);
    const imgs = [...html.matchAll(/<img\b[^>]*src="[^"]*\/native-[^"]+"[^>]*>/g)].map(m => m[0]).filter(img => !img.includes("'+"));
    for (const img of imgs) {
      assert.match(img, /width="600" height="1304"/);
      assert.match(img, /srcset="[^"]*-600\.webp 600w, [^"]*-900\.webp 900w"/);
      assert.match(img, /loading="lazy"/);
      assert.match(img, lang === 'de' && !img.includes('pairing-art-en') ? /alt="Original-iPhone-Screenshot/ : /alt="Original[ -]iPhone[ -]Screenshot/i);
    }
  }
  for (const lang of ['de', 'en']) for (const base of ['', '/website']) {
    const home = renderWebsite(template, { base, lang }).split('<script>')[0].match(/<main id="home"[\s\S]*?<\/main>/)[0];
    const latest = renderWebsite(template, { page: 'tech', base, lang }).split('<script>')[0].match(/<section id="latest"[\s\S]*?<\/section>/)[0];
    const pk = home.match(/<section id="personal-key-exchange"[\s\S]*?<\/section>/)[0];
    assert.match(pk, new RegExp(`shot-navy" src="${base}/media/native-navy-pairing-methods-600\\.webp"[\\s\\S]*shot-sand" src="${base}/media/native-sand-pairing-methods-600\\.webp"`));
    assert.doesNotMatch(pk, /keine Aufnahme vor|No Navy capture/);
    const exp = home.match(/<section id="experience"[\s\S]*?<\/section>/)[0];
    assert.deepEqual([...exp.matchAll(/<li class="sx">[\s\S]*?src="[^"]*\/((?:native|app)-[a-z-]+?)(?:-600)?\.webp"/g)].map(m => m[1]),
      ['native-navy-pairing-qr', 'native-sand-options', 'native-navy-nearby', 'native-navy-conversation']);
    for (const n of ['sand-pairing-qr', 'sand-nearby', 'sand-conversation']) assert.ok(exp.includes(`native-${n}-600.webp`), n);
    assert.ok(exp.includes(lang === 'de' ? 'Beide Personen benötigen Qyveil.' : 'Both people need Qyveil.'));
    for (const n of ['navy-attachments', 'sand-attachments', 'sand-options', 'navy-call', 'sand-call']) assert.ok(latest.includes(`native-${n}-600.webp`), n);
    for (const key of ['shotPairCap', 'shotAttachCap', 'shotOptCap', 'shotCallCap', 'shotLang', 'expShotSrc', 'galPayCap'])
      assert.match(home + latest, new RegExp(`data-t="${key}">[^<]+<`), key);
    assert.ok((home + latest).includes(lang === 'de' ? 'englisch' : 'English'));
    const hero = home.match(/<figure class="hero-screen">[\s\S]*?<\/figure>/)[0];
    assert.ok(hero.includes(`src="${base}/media/hero-demo.mp4"`));
    assert.doesNotMatch(hero, /\bautoplay\b/);
    assert.ok(hero.includes(lang === 'de' ? 'Qyveil im Video · deutsche Oberfläche' : 'Qyveil in action · German interface'));
  }
});

test('only the fixed public artwork paths and read methods are accepted', () => {
  for (const path of ['/media/unknown.webp', '/media/../package.json',
    '/media/%2e%2e/package.json', '/media/pairing-en.webp/extra',
    '/media/constructor', '/website/media/__proto__', '/media/app-calls.webp/extra',
    '/website/media/app-private.webp', '/media/%61pp-pairing.webp']) {
    const res = response();
    assert.equal(serveWebsiteImage(path, { method: 'GET' }, res), false);
    assert.equal(res.ended, false);
  }
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const res = response();
    assert.equal(serveWebsiteImage('/media/native-navy-nearby-600.webp', { method }, res), true);
    assert.equal(res.status, 405);
    assert.equal(res.headers.Allow, 'GET, HEAD');
    assert.equal(res.body, undefined);
  }
});

test('themed gallery: native pairs where available, labelled single-theme app previews otherwise', () => {
  const template = fs.readFileSync(new URL('../server/templates/landing-page.html', import.meta.url), 'utf8');
  for (const name of ['app-sand-contacts']) {
    const get = response();
    assert.equal(serveWebsiteImage(`/website/media/${name}.webp`, { method: 'GET' }, get), true);
    assert.deepEqual(webpSize(get.body), [780, 1688], name);
  }
  for (const gone of ['app-navy-login', 'app-sand-login', 'app-navy-contacts', 'app-sand-wallet', 'app-pairing', 'app-protection', 'app-calls', 'app-attachments', 'app-navy-payment',
    'app-nearby', 'app-received', 'app-payment-offer', 'app-payment-request', 'pairing-de', 'pairing-en',
    'app-navy-conversation', 'app-sand-conversation', 'app-navy-wallet']) {
    assert.equal(serveWebsiteImage(`/media/${gone}.webp`, { method: 'GET' }, response()), false, gone);
    assert.ok(!template.includes(`/${gone}.webp`), gone);
  }
  assert.match(template, /\.shot img\.shot-sand\{display:none!important\}/);
  assert.match(template, /html\[data-theme="sand"\] \.shot img\.shot-navy\{display:none!important\}/);
  assert.doesNotMatch(template.split('<script')[0].slice(0, 400), /data-theme=/);
  const fig = k => template.match(new RegExp(`<figure class="shot" data-capture="${k}">[\\s\\S]*?<\\/figure>`))[0];
  assert.match(fig('login'), /shot-navy" src="__WEBSITE_MEDIA__\/native-navy-login-600/);
  assert.match(fig('login'), /shot-sand" src="__WEBSITE_MEDIA__\/native-sand-login-600/);
  assert.match(fig('contacts'), /native-navy-contacts-600[\s\S]*shot-sand" src="__WEBSITE_MEDIA__\/app-sand-contacts\.webp"[^>]*alt="App-Vorschau \(Sand/);
  assert.match(fig('payment'), /native-navy-payment-600[\s\S]*native-sand-payment-600/);
  assert.match(fig('wallet'), /native-navy-wallet-600[^>]*geschwärzt[\s\S]*native-sand-wallet-600[^>]*geschwärzt/);
  assert.match(fig('conversation'), /shot-navy" src="__WEBSITE_MEDIA__\/native-navy-conversation-600[\s\S]*shot-sand" src="__WEBSITE_MEDIA__\/native-sand-conversation-600/);
  assert.match(fig('settings'), /native-navy-settings-600[\s\S]*native-sand-settings-600/);
  const exp = template.indexOf('data-t="expNote"'), wallet = template.indexOf('id="wallet-overview"');
  for (const s of ['login', 'contacts', 'conversation', 'settings']) { const i = template.indexOf(`data-capture="${s}"`); assert.ok(i > exp && i < wallet, s); }
  for (const s of ['wallet', 'payment']) { const i = template.indexOf(`data-capture="${s}"`); assert.ok(i > wallet && i < template.indexOf('data-t="hwFeatH"'), s); }
  const cap = (k, lang) => { const m = new RegExp(`${k}:'((?:[^'\\\\]|\\\\.)*)'`, 'g'); return [...template.matchAll(m)].map(x => x[1])[lang === 'de' ? 0 : 1]; };
  assert.match(cap('galConversationCap', 'de'), /Original-iPhone-Screenshots in Navy und Sand; keine Nachricht dargestellt/);
  assert.match(cap('galConversationCap', 'en'), /original iPhone screenshots in Navy and Sand; no message shown/i);
  assert.match(cap('galContactsCap', 'de'), /Personal notes.*gekoppelter Kontakt.*Navy: Original-iPhone-Screenshot; Sand: App-Vorschau/);
  assert.match(cap('galContactsCap', 'en'), /Personal notes.*paired contact.*Navy: original iPhone screenshot; Sand: app preview/);
  assert.match(cap('galLoginCap', 'de'), /Original-iPhone-Screenshots in Navy und Sand/);
  assert.match(cap('galWalletCap', 'de'), /Original-iPhone-Screenshots in Navy und Sand.*geschwärzt/);
  assert.match(cap('galWalletCap', 'en'), /original iPhone screenshots in Navy and Sand.*redacted/);
  for (const lang of ['de', 'en']) {
    assert.doesNotMatch(cap('galPayCap', lang) + cap('galWalletCap', lang), /Mainnet|Testnet/);
    assert.match(cap('galPayCap', lang), /keine ausgeführte Zahlung|not a completed payment/);
    assert.match(cap('galSource', lang), /Original-iPhone-Screenshot|original iPhone screenshot/);
    assert.doesNotMatch(cap('shotLang', lang) + cap('galSource', lang), /German|deutsche Oberfläche/);
  }
  for (const alt of template.match(/alt="[^"]*Contact 70C8[^"]*"/g)) assert.match(alt, /App-Vorschau|App preview/);
  for (const k of ['galLabel']) { assert.ok(cap(k, 'de')); assert.ok(cap(k, 'en')); }
});

test('no legacy black/green still screenshots on any route, language or base', () => {
  const template = fs.readFileSync(new URL('../server/templates/landing-page.html', import.meta.url), 'utf8');
  const legacy = /\/(?:app-nearby|app-received|app-payment-offer|app-payment-request|pairing-de|pairing-en|app-navy-conversation|app-sand-conversation|app-navy-wallet)\.webp|'\/app-navy-'/;
  assert.doesNotMatch(template, legacy);
  for (const name of ['app-nearby', 'app-received', 'app-payment-offer', 'app-payment-request', 'pairing-de', 'pairing-en'])
    assert.ok(!fs.existsSync(new URL(`../server/assets/${name}.webp`, import.meta.url)), `${name} removed`);
  for (const lang of ['de', 'en']) for (const page of ['', 'how-to', 'tech', 'trust', 'wallet']) for (const base of ['', '/website']) {
    const html = renderWebsite(template, { page, base, lang });
    assert.doesNotMatch(html, legacy, `${page || 'home'} ${lang}`);
    const stills = [...html.matchAll(/<img\b[^>]*\bsrc="([^"]*\/media\/[^"]+\.webp)"/g)].map(m => m[1].split('/').pop());
    for (const f of stills) assert.match(f, /^(?:native-(?:navy|sand)-[a-z-]+-600|app-sand-contacts|logo-(?:navy|sand))\.webp$/, f);
  }
});

test('how-to pairing screenshots switch between Navy and Sand originals', () => {
  const template = fs.readFileSync(new URL('../server/templates/landing-page.html', import.meta.url), 'utf8');
  for (const n of ['pairing-methods', 'pairing-qr']) assert.equal((template.match(new RegExp(`qvPair\\('${n}'`, 'g')) ?? []).length, 2, n);
  assert.doesNotMatch(template, /qvNi\('','sand-pairing/);
});
