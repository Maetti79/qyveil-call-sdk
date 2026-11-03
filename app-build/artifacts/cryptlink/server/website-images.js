const fs = require('node:fs');
const path = require('node:path');

// Load the small, fixed public assets once, not synchronously on every request.
// Missing deployment assets fail at startup rather than crashing a live request.
// Never turn a request path into a filesystem path.
const NATIVE_SCREENSHOTS = [
  'navy-login', 'sand-login', 'navy-contacts', 'sand-pairing-methods', 'sand-pairing-qr',
  'sand-options', 'navy-attachments', 'sand-attachments', 'navy-payment', 'sand-payment',
  'navy-call', 'sand-call', 'sand-wallet',
  'navy-pairing-qr', 'navy-nearby', 'sand-nearby', 'navy-conversation', 'sand-conversation',
  'navy-wallet', 'navy-prepare-payment', 'sand-prepare-payment', 'navy-settings', 'sand-settings', 'navy-pairing-methods',
];
const images = new Map([
  'transport-push-stun.svg', 'transport-local.svg',
  'hero-demo.mp4', 'hero-video-poster.webp',
  'logo-navy.webp', 'logo-sand.webp',
  // Browser app preview kept only where no original iPhone screenshot exists.
  'app-sand-contacts.webp',
  // Optimized original iPhone screenshots (see docs/WEBSITE-IPHONE-SCREENSHOTS.md).
  ...NATIVE_SCREENSHOTS.flatMap(name => [600, 900].map(width => `native-${name}-${width}.webp`)),
].map(name => [
  name, fs.readFileSync(path.join(__dirname, 'assets', name)),
]));

function serveWebsiteImage(pathname, req, res) {
  const match = /^\/(?:website\/)?media\/([^/]+)$/.exec(pathname);
  if (!match || !images.has(match[1])) return false;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    res.end();
    return true;
  }
  const bytes = images.get(match[1]);
  if (match[1] === 'hero-demo.mp4') {
    const headers = {
      'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    };
    const range = req.method === 'GET' && req.headers?.range;
    if (range) {
      const parts = /^bytes=(\d*)-(\d*)$/.exec(range);
      let start = 0, end = bytes.length - 1;
      if (parts && parts[1]) {
        start = Number(parts[1]);
        if (parts[2]) end = Math.min(Number(parts[2]), end);
      } else if (parts && parts[2]) {
        start = Math.max(0, bytes.length - Number(parts[2]));
      }
      if (!parts || (!parts[1] && !parts[2]) || !Number.isSafeInteger(start) ||
          !Number.isSafeInteger(end) || start > end || start >= bytes.length ||
          (!parts[1] && Number(parts[2]) === 0)) {
        res.writeHead(416, { ...headers, 'Content-Range': `bytes */${bytes.length}`, 'Content-Length': 0 });
        res.end();
        return true;
      }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${bytes.length}`,
        'Content-Length': end - start + 1 });
      res.end(bytes.subarray(start, end + 1));
      return true;
    }
    res.writeHead(200, { ...headers, 'Content-Length': bytes.length });
    res.end(req.method === 'HEAD' ? undefined : bytes);
    return true;
  }
  res.writeHead(200, {
    'Content-Type': match[1].endsWith('.svg') ? 'image/svg+xml' : 'image/webp',
    'Content-Length': bytes.length,
    'Cache-Control': 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(req.method === 'HEAD' ? undefined : bytes);
  return true;
}

module.exports = { serveWebsiteImage, NATIVE_SCREENSHOTS };
