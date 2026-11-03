import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('..', import.meta.url));
const plugin = require('../plugins/with-qyveil-icons.cjs');
const config = JSON.parse(await readFile(path.join(root, 'app.json'), 'utf8')).expo;
assert.equal(config.icon, './assets/images/app-icon-navy.png');
assert.equal(config.ios.icon, config.icon);
assert.ok(config.plugins.includes('./plugins/with-qyveil-icons.cjs'));
const info = { CFBundleIcons: { CFBundlePrimaryIcon: { CFBundleIconName: 'AppIcon' }, CFBundleAlternateIcons: { Existing: {} } } };
plugin.configureInfo(info);
assert.equal(info.CFBundleIcons.CFBundlePrimaryIcon.CFBundleIconName, 'AppIcon');
assert.ok(info.CFBundleIcons.CFBundleAlternateIcons.Existing);
assert.equal(info.CFBundleIcons.CFBundleAlternateIcons.QyveilSand.CFBundleIconName, 'QyveilSand');
const builds = { app: { buildSettings: { INFOPLIST_FILE: 'App/Info.plist' } }, project: { buildSettings: {} } };
plugin.configureBuilds(builds);
plugin.configureBuilds(builds);
assert.equal(builds.app.buildSettings.ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES, 'QyveilSand');
assert.equal(builds.app.buildSettings.ASSETCATALOG_COMPILER_INCLUDE_ALL_APPICON_ASSETS, 'YES');
assert.deepEqual(builds.project.buildSettings, {});
const temp = await mkdtemp(path.join(tmpdir(), 'qyveil-icons-'));
try {
  await plugin.writeAssets(temp, root);
  for (const [name, ext, filename] of [
    ['QyveilSand', 'appiconset', 'app-icon-sand.png'],
    ['QyveilLogoNavy', 'imageset', 'logo-navy.png'],
    ['QyveilLogoSand', 'imageset', 'logo-sand.png'],
  ]) {
    const folder = path.join(temp, `${name}.${ext}`);
    const contents = JSON.parse(await readFile(path.join(folder, 'Contents.json'), 'utf8'));
    assert.equal(contents.images[0].filename, filename);
    assert.deepEqual(await readFile(path.join(folder, filename)), await readFile(path.join(root, 'assets/images', filename)));
    if (ext === 'appiconset') assert.equal(contents.images[0].size, '1024x1024');
  }
} finally { await rm(temp, { recursive: true, force: true }); }
const swift = await readFile(path.join(root, 'modules/qyveil-ratchet-probe/ios/QyveilAppIcon.swift'), 'utf8');
for (const guard of ['DispatchQueue.main.async', 'app.applicationState == .active', 'app.supportsAlternateIcons',
  '!changing', 'target != self.desiredIcon', 'needsSync = false', 'UIApplication.didBecomeActiveNotification']) {
  assert.ok(swift.includes(guard), guard);
}
assert.match(swift, /theme == "sand" \? "QyveilSand" : nil/);
// Verify the bridge against the installed Expo API, not a permissive mock.
// Expo's Swift Promise rejects with code + description, not a third NSError.
const expoRequire = createRequire(require.resolve('expo/package.json'));
const promiseAPI = await readFile(path.join(
  path.dirname(expoRequire.resolve('expo-modules-core/package.json')), 'ios/Core/Promise.swift',
), 'utf8');
assert.match(promiseAPI, /public func reject\(_ code: String, _ description: String\)/);
const moduleSource = await readFile(path.join(root, 'modules/qyveil-ratchet-probe/ios/QyveilRatchetProbeModule.swift'), 'utf8');
const iconBridge = moduleSource.slice(moduleSource.indexOf('AsyncFunction("syncAppIcon")'), moduleSource.indexOf('Function("labVersion")'));
assert.match(iconBridge, /if error != nil \{\s+promise\.reject\("APP_ICON_CHANGE_FAILED", "The app icon could not be changed\."\)\s+\} else \{\s+promise\.resolve\(true\)/);
console.log('PASS: icon build assets, compiler configuration and native lifecycle source guards; not a signed iPhone test.');
