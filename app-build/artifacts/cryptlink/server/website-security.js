const { createHash } = require('node:crypto');

// Hash only the trusted local template, never request input or injected markup.
// Rendering translations/navigation must preserve these blocks byte-for-byte.
function blockHashes(template, tag) {
  return [...template.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))]
    .map(([, body]) => `'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`);
}

const responseHeaders = Object.freeze({
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
});
// Match the already observed edge HSTS; do not weaken/remove the edge policy.
const productionHeaders = Object.freeze({
  ...responseHeaders,
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
});

function websiteHeaders(template, { production = true } = {}) {
  const scripts = blockHashes(template, 'script');
  const styles = blockHashes(template, 'style');
  if (!scripts.length || !styles.length) throw new Error('Website CSP blocks missing');
  const policy = [
    "default-src 'none'",
    `script-src ${scripts.join(' ')}`,
    "script-src-attr 'none'",
    `style-src ${styles.join(' ')}`,
    "style-src-attr 'none'",
    "img-src 'self' data:",
    "media-src 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    "form-action 'none'",
    "connect-src 'none'",
    // Only development can be embedded in Replit's preview iframe.
    ...(production ? ["frame-ancestors 'none'"] : []),
  ].join('; ');
  return {
    ...(production ? productionHeaders : responseHeaders),
    'Content-Security-Policy': policy,
  };
}

module.exports = { websiteHeaders, productionHeaders };
