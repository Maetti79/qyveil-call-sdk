const { getDefaultConfig } = require('expo/metro-config');
const fs = require('node:fs');
const path = require('node:path');
const { renderWebsite, websiteRoute } = require('./server/website');
const { websiteHeaders } = require('./server/website-security');
const { serveWebsiteImage } = require('./server/website-images');

const config = getDefaultConfig(__dirname);
const previous = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const next = previous ? previous(middleware, server) : middleware;
  return (req, res, nextHandler) => {
    const url = new URL(req.url || '/', 'http://localhost');
    if (serveWebsiteImage(url.pathname, req, res)) return;
    // Development root opens the app. The public website has its own route;
    // native Expo manifests and app routes remain handled by Metro.
    const website = websiteRoute(url.pathname);
    if (website &&
        !req.headers['expo-platform'] && !url.searchParams.has('platform') &&
        !String(req.headers.accept || '').includes('application/expo')) {
      const html = fs.readFileSync(path.join(__dirname, 'server/templates/landing-page.html'), 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache',
        ...websiteHeaders(html, { production: false }),
      });
      return res.end(renderWebsite(html, { ...website, lang: url.searchParams.get('lang') }));
    }
    return next(req, res, nextHandler);
  };
};
module.exports = config;
