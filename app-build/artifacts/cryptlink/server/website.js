// Server-render the trusted, local bilingual template so legal/security text
// remains available without JavaScript. No request input is evaluated as code.
const vm = require('node:vm');

const pages = Object.freeze({
  trust: 'tr', privacy: 'pr', terms: 'te', support: 'su', imprint: 'im', tech: 'tc', contact: 'co', wallet: 'wa', 'how-to': 'ht',
});
const escape = value => String(value).replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const CANONICAL_ORIGIN = 'https://qyveil.com';
let cachedTemplate, cachedTranslations;

function translations(template) {
  if (cachedTemplate === template) return cachedTranslations;
  const script = template.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  const boundary = script?.indexOf("var lang='de'");
  if (!script || boundary < 0) throw new Error('Website translation boundary missing');
  const context = {};
  vm.runInNewContext(script.slice(0, boundary) + '\nthis.translations=T;})();',
    context, { timeout: 1000 });
  cachedTemplate = template;
  cachedTranslations = context.translations;
  return cachedTranslations;
}

// Anchors that live inside the Tech Center article, so old home anchors such as
// #how or #quantum keep working by resolving to the Tech Center route.
function techAnchors(template) {
  const article = template.match(/id="v-tech"[\s\S]*?<\/article>/)?.[0] || '';
  return new Set([...article.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]).filter(id => !id.startsWith('v-')));
}

function websiteRoute(pathname) {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized === '/website') return { page: '', base: '/website' };
  const match = normalized.match(/^\/(website\/)?(trust|privacy|terms|support|imprint|tech|contact|wallet|how-to)$/);
  return match ? { page: match[2], base: match[1] ? '/website' : '' } : null;
}

function renderWebsite(template, { page = '', base = '/website', lang = 'de' } = {}) {
  if (page && !Object.hasOwn(pages, page)) throw new Error('Unknown website page');
  lang = lang === 'en' ? 'en' : 'de';
  const t = translations(template)[lang];
  const marker = template.indexOf('<script>');
  let markup = template.slice(0, marker);
  const script = template.slice(marker);
  markup = markup.replace(/<html lang="de">/, `<html lang="${lang}">`)
    .replace(/(<([a-z][\w-]*)\b[^>]*\bdata-t-html="([^"]+)"[^>]*>)[\s\S]*?<\/\2>/g,
      (all, open, tag, key) => t[key] == null ? all : `${open}${t[key]}</${tag}>`)
    .replace(/(<([a-z][\w-]*)\b[^>]*\bdata-t="([^"]+)"[^>]*>)[\s\S]*?<\/\2>/g,
      (all, open, tag, key) => t[key] == null ? all : `${open}${escape(t[key])}</${tag}>`);
  const title = page ? `${t[pages[page] + 'H']} – Qyveil` : t.title;
  const description = page === 'wallet' ? t.waDescription : page === 'how-to' ? t.htDescription : page
    ? (lang === 'de' ? `${t[pages[page] + 'H']} von Qyveil: Informationen zur iPhone-App und ihrem aktuellen Stand.`
      : `${t[pages[page] + 'H']} for Qyveil: information about the iPhone app and its current status.`)
    : t.lead;
  markup = markup.replace(/<title>[\s\S]*?<\/title>/, `<title>${escape(title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*"/, `$1${escape(description)}"`)
    .replace(/(<meta property="og:title" content=")[^"]*"/, `$1${escape(title)}"`)
    .replace(/(<meta property="og:description" content=")[^"]*"/, `$1${escape(description)}"`);
  // Canonical origin: the production URL the app itself links to (Settings →
  // "Help at qyveil.com"); never derived from request or dev environment.
  markup = markup.replace(/<link rel="canonical" href="[^"]*">/,
    `<link rel="canonical" href="${CANONICAL_ORIGIN}/${page}${lang === 'en' ? '?lang=en' : ''}">`);
  if (page) {
    markup = markup.replace('id="home"', 'id="home" class="off"')
      .replace(`class="legal" id="v-${page}"`, `class="legal on" id="v-${page}"`);
  }
  const tech = techAnchors(template);
  const ids = key => new Set([...String(t[key] || '').matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
  const trust = ids('trDoc'), howto = ids('htDoc'), contact = ids('coDoc');
  markup = markup.replace(/href="#([^"]+)"/g, (_, anchor) =>
    Object.hasOwn(pages, anchor)
      ? `href="${base}/${anchor}?lang=${lang}"`
      : tech.has(anchor) ? `href="${base}/tech?lang=${lang}#${anchor}"`
      : trust.has(anchor) ? `href="${base}/trust?lang=${lang}#${anchor}"`
      : howto.has(anchor) ? `href="${base}/how-to?lang=${lang}#${anchor}"`
      : contact.has(anchor) ? `href="${base}/contact?lang=${lang}#${anchor}"`
      : `href="${base || '/'}?lang=${lang}#${anchor}"`);
  const current = page ? `${base}/${page}` : base || '/';
  markup = markup.replace(/(data-lang="(de|en)" aria-pressed=")(true|false)"/g,
    (_, prefix, buttonLang) => `${prefix}${buttonLang === lang}"`);
  markup = markup.replace('<body>', `<body><noscript><nav aria-label="Language" class="noscript-language"><a href="${current}?lang=de">Deutsch</a> · <a href="${current}?lang=en">English</a></nav></noscript>`);
  markup = markup.replaceAll('__WEBSITE_MEDIA__', `${base}/media`);
  return markup + script;
}

module.exports = { renderWebsite, websiteRoute };
