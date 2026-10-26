import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

// Rebuild all icon assets from the editable vector master. Requires ImageMagick.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const images = resolve(root, 'assets/images');
const output = resolve(root, 'assets/icon-kit');
await mkdir(output, { recursive: true });
const master = await readFile(resolve(images, 'cryptlink-eye.svg'), 'utf8');
const mark = master.replace('  <rect width="1024" height="1024" fill="#000000"/>\n', '');
const foreground = mark.replace('<g id="eye"', '<g transform="translate(92.16 92.16) scale(.82)" id="eye"');
const monochrome = foreground.replaceAll('#5BFF45', '#FFFFFF');
await writeFile(resolve(output, 'cryptlink-eye.svg'), master);
await writeFile(resolve(output, 'cryptlink-eye-transparent.svg'), mark);
await writeFile(resolve(output, 'android-adaptive-foreground.svg'), foreground);
await writeFile(resolve(output, 'android-monochrome.svg'), monochrome);

function render(svg, png, size, transparent = false) {
  execFileSync('magick', ['-background', transparent ? 'none' : '#000000', '-density', '192', svg,
    '-resize', `${size}x${size}`, ...(transparent ? [] : ['-alpha', 'off']), '-strip',
    `${transparent ? 'PNG32' : 'PNG24'}:${png}`]);
}
render(resolve(images, 'cryptlink-eye.svg'), resolve(images, 'icon.png'), 1024);
await copyFile(resolve(images, 'icon.png'), resolve(images, 'cryptlink-icon.png'));
await copyFile(resolve(images, 'icon.png'), resolve(output, 'ios-app-icon-1024.png'));
await copyFile(resolve(images, 'icon.png'), resolve(output, 'expo-project-icon-1024.png'));
render(resolve(output, 'android-adaptive-foreground.svg'), resolve(images, 'adaptive-icon.png'), 1024, true);
render(resolve(output, 'android-monochrome.svg'), resolve(images, 'monochrome-icon.png'), 1024, true);
render(resolve(images, 'cryptlink-eye.svg'), resolve(images, 'favicon.png'), 48);
for (const size of [16, 32, 48, 64, 128, 180, 192, 256, 512, 1024]) {
  render(resolve(images, 'cryptlink-eye.svg'), resolve(output, `cryptlink-eye-${size}.png`), size);
}
render(resolve(output, 'cryptlink-eye-transparent.svg'), resolve(output, 'cryptlink-eye-transparent-1024.png'), 1024, true);
await copyFile(resolve(output, 'cryptlink-eye-180.png'), resolve(output, 'apple-touch-icon.png'));
for (const file of ['adaptive-icon.png', 'monochrome-icon.png', 'favicon.png']) {
  await copyFile(resolve(images, file), resolve(output, file));
}
console.log('Exported CryptLink icon kit from SVG master.');