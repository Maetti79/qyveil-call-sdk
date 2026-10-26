import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const args = Object.fromEntries(process.argv.slice(2).map(value => {
  const split = value.indexOf('='); return [value.slice(0, split).replace(/^--/, ''), value.slice(split + 1)];
}));
const { domain, team, certificate } = args;
if (!domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain) || !team || !/^[A-Z0-9]{10}$/.test(team) ||
  !certificate || !/^(?:[A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2}$/.test(certificate)) {
  throw new Error('Usage: node scripts/configure-domain.mjs --domain=app.example.org --team=APPLE_TEAM_ID --certificate=SHA256_COLON_SEPARATED');
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(await readFile(path.join(root, 'app.json'), 'utf8'));
config.expo.ios.associatedDomains = [`applinks:${domain.toLowerCase()}`];
config.expo.android.intentFilters = [{
  action: 'VIEW', autoVerify: true,
  data: [{ scheme: 'https', host: domain.toLowerCase(), pathPrefix: '/m' }],
  category: ['BROWSABLE', 'DEFAULT'],
}];
config.expo.extra.httpsDomain = domain.toLowerCase();
await writeFile(path.join(root, 'app.json'), JSON.stringify(config, null, 2) + '\n');
const wellKnown = path.join(root, 'link-site', '.well-known');
await mkdir(wellKnown, { recursive: true });
await writeFile(path.join(wellKnown, 'apple-app-site-association'), JSON.stringify({
  applinks: { apps: [], details: [{ appID: `${team}.${config.expo.ios.bundleIdentifier}`, paths: ['/m', '/m/'] }] },
}, null, 2) + '\n');
await writeFile(path.join(wellKnown, 'assetlinks.json'), JSON.stringify([{
  relation: ['delegate_permission/common.handle_all_urls'],
  target: { namespace: 'android_app', package_name: config.expo.android.package, sha256_cert_fingerprints: [certificate.toUpperCase()] },
}], null, 2) + '\n');
console.log('Static native link configuration and public domain association files generated. Rebuild both native apps and host link-site at the domain root.');