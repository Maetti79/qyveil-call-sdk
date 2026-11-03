/**
 * Standalone production server for Expo static builds.
 *
 * Serves the output of build.js (static-build/) with two special routes:
 * - GET / or /manifest with expo-platform header → platform manifest JSON
 * - GET / without expo-platform → landing page HTML
 * Everything else falls through to static file serving from ./static-build/.
 *
 * Zero external dependencies — uses only Node.js built-ins (http, fs, path).
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { renderWebsite, websiteRoute } = require('./website');
const { websiteHeaders, productionHeaders } = require('./website-security');
const { serveWebsiteImage } = require('./website-images');

const STATIC_ROOT = path.resolve(__dirname, '..', 'static-build');
const TEMPLATE_PATH = path.resolve(__dirname, 'templates', 'landing-page.html');
const basePath = (process.env.BASE_PATH || '/').replace(/\/+$/, '');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.map': 'application/json',
};

function getAppName() {
  try {
    const appJsonPath = path.resolve(__dirname, '..', 'app.json');
    const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf-8'));
    return typeof appJson.expo?.name === 'string'
      ? appJson.expo.name
      : 'App Landing Page';
  } catch {
    return 'App Landing Page';
  }
}

function escapeHtml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function toScriptString(value) {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026');
}

function serveManifest(platform, res) {
  // Do not construct filesystem paths from request header values, even though
  // the dispatcher also allowlists them.
  const manifests = {
    ios: path.join(STATIC_ROOT, 'ios', 'manifest.json'),
    android: path.join(STATIC_ROOT, 'android', 'manifest.json'),
  };
  if (!Object.hasOwn(manifests, platform)) {
    res.writeHead(400);
    return res.end('Unsupported platform');
  }
  const manifestPath = manifests[platform];

  if (!fs.existsSync(manifestPath)) {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({ error: `Manifest not found for platform: ${platform}` }),
    );
    return;
  }

  const manifest = fs.readFileSync(manifestPath, 'utf-8');
  res.writeHead(200, {
    'content-type': 'application/json',
    'expo-protocol-version': '1',
    'expo-sfv-version': '0',
  });
  res.end(manifest);
}

function serveLandingPage(req, res, landingPageTemplate, appName) {
  const forwardedProto = req.headers['x-forwarded-proto'];
  const protocol = forwardedProto || 'https';
  const host = req.headers['x-forwarded-host'] || req.headers['host'];
  const baseUrl = `${protocol}://${host}`;
  const expsUrl = `exps://${host}${basePath}`;

  const html = landingPageTemplate
    .replace(/BASE_URL_PLACEHOLDER/g, baseUrl)
    .replace(/EXPS_URL_ATTRIBUTE_PLACEHOLDER/g, escapeHtml(expsUrl))
    .replace(/EXPS_URL_JSON_PLACEHOLDER/g, toScriptString(expsUrl))
    .replace(/APP_NAME_PLACEHOLDER/g, escapeHtml(appName))
    .replace(/BROWSER_LAB_PATH_PLACEHOLDER/g, escapeHtml(`${basePath}/ratchet-lab`));

  const url = new URL(req.url || '/', 'http://localhost');
  const localPath = basePath && url.pathname.startsWith(basePath + '/')
    ? url.pathname.slice(basePath.length) : url.pathname;
  const website = websiteRoute(localPath) || { page: '', base: '' };
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    ...websiteHeaders(landingPageTemplate),
  });
  res.end(renderWebsite(html, {
    ...website, base: basePath + website.base, lang: url.searchParams.get('lang'),
  }));
}

function serveStaticFile(urlPath, res) {
  const safePath = path.normalize(urlPath).replace(/^(\.\.(\/|\\|$))+/, '');
  let filePath = path.join(STATIC_ROOT, safePath);

  if (!filePath.startsWith(STATIC_ROOT)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const content = fs.readFileSync(filePath);
  res.writeHead(200, { 'content-type': contentType, 'cache-control': 'no-cache' });
  res.end(content);
}

const landingPageTemplate = fs.readFileSync(TEMPLATE_PATH, 'utf-8');
const appName = getAppName();

const server = http.createServer((req, res) => {
  // Include basic response hardening on assets, manifests and errors as well.
  for (const [name, value] of Object.entries(productionHeaders)) res.setHeader(name, value);
  let pathname;
  try {
    // Validate the supplied authority, but never use it as the parsing base.
    new URL(`http://${req.headers.host || 'localhost'}`);
    const url = new URL(req.url || '/', 'http://localhost');
    pathname = path.posix.normalize('/' + decodeURIComponent(url.pathname).replace(/\\/g, '/')).replace(/^\/+/, '/');
    if (pathname.includes('\0')) throw new Error('Invalid path');
  } catch {
    res.writeHead(400, { 'content-type': 'text/plain' });
    return res.end('Bad Request');
  }

  if (basePath && (pathname === basePath || pathname.startsWith(basePath + '/'))) {
    pathname = pathname.slice(basePath.length) || '/';
  }

  if (serveWebsiteImage(pathname, req, res)) return;
  const website = websiteRoute(pathname);
  if (pathname === '/' || website || pathname === '/manifest') {
    const platform = req.headers['expo-platform'];
    if ((pathname === '/' || pathname === '/manifest') &&
        (platform === 'ios' || platform === 'android')) {
      return serveManifest(platform, res);
    }

    if (pathname === '/' || website) {
      return serveLandingPage(req, res, landingPageTemplate, appName);
    }
  }

  // Never expose the development browser app, including stale web exports.
  const browserPaths = ['/ratchet', '/ratchet-lab', '/ratchet-wasm', '/web', '/settings'];
  if (browserPaths.some(prefix => pathname === prefix || pathname.startsWith(prefix + '/'))) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('Not Found');
  }
  serveStaticFile(pathname, res);
});

const port = parseInt(process.env.PORT || '3000', 10);
server.listen(port, '0.0.0.0', () => {
  console.log(`Serving static Expo build on port ${port}`);
});
