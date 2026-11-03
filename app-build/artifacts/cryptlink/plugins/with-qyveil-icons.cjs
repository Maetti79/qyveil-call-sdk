const fs = require('node:fs/promises');
const path = require('node:path');
const { withInfoPlist, withXcodeProject, withDangerousMod, IOSConfig } = require('expo/config-plugins');

const ALTERNATE = 'QyveilSand';
function configureInfo(info) {
  const icons = info.CFBundleIcons || {};
  info.CFBundleIcons = {
    ...icons,
    CFBundleAlternateIcons: {
      ...(icons.CFBundleAlternateIcons || {}),
      [ALTERNATE]: { CFBundleIconName: ALTERNATE, UIPrerenderedIcon: false },
    },
  };
  return info;
}

function configureBuilds(section) {
  for (const entry of Object.values(section)) {
    const settings = entry?.buildSettings;
    if (!settings?.INFOPLIST_FILE) continue;
    const previous = String(settings.ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES || '').replaceAll('"', '').split(/\s+/);
    settings.ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES = [...new Set([...previous, ALTERNATE].filter(Boolean))].join(' ');
    settings.ASSETCATALOG_COMPILER_INCLUDE_ALL_APPICON_ASSETS = 'YES';
  }
}

async function writeAssets(catalog, root) {
  const images = path.join(root, 'assets/images');
  for (const [name, source, icon] of [
    [ALTERNATE, 'app-icon-sand.png', true],
    ['QyveilLogoNavy', 'logo-navy.png', false],
    ['QyveilLogoSand', 'logo-sand.png', false],
  ]) {
    const folder = path.join(catalog, `${name}.${icon ? 'appiconset' : 'imageset'}`);
    await fs.mkdir(folder, { recursive: true });
    await fs.copyFile(path.join(images, source), path.join(folder, source));
    // Same universal 1024px iOS icon format used by Expo's own icon generator.
    const image = icon
      ? { filename: source, idiom: 'universal', platform: 'ios', size: '1024x1024' }
      : { filename: source, idiom: 'universal', scale: '1x' };
    await fs.writeFile(path.join(folder, 'Contents.json'), JSON.stringify({ images: [image], info: { author: 'xcode', version: 1 } }, null, 2));
  }
}

function withQyveilIcons(config) {
  config = withInfoPlist(config, mod => { configureInfo(mod.modResults); return mod; });
  config = withXcodeProject(config, mod => { configureBuilds(mod.modResults.pbxXCBuildConfigurationSection()); return mod; });
  return withDangerousMod(config, ['ios', async mod => {
    await writeAssets(path.join(IOSConfig.Paths.getSourceRoot(mod.modRequest.projectRoot), 'Images.xcassets'), mod.modRequest.projectRoot);
    return mod;
  }]);
}
module.exports = withQyveilIcons;
module.exports.configureInfo = configureInfo;
module.exports.configureBuilds = configureBuilds;
module.exports.writeAssets = writeAssets;
