// Deterministic cleanup of the supplied Navy/Sand logo art (no re-creation).
// Crops each original to its measured tile box, masks a rounded rect slightly
// inside the tile to drop the coloured exterior fringe. Originals untouched.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = resolve(root, '../../attached_assets');
const out = resolve(root, 'assets/images');
// Tile boxes measured via: alpha extract, threshold 90%, open Disk:6, %@.
const themes = {
  navy: { file: 'ChatGPT-Bild_2._Nov._2026,_10_18_22-1_1793611110821.png', box: [175, 180, 896, 906], fill: '#0B1F3B' },
  sand: { file: 'ChatGPT-Bild_2._Nov._2026,_10_18_23-2_1793611110823.png', box: [123, 130, 991, 1009], fill: '#F9F5EA' },
};
const inset = 10; // px removed from each tile edge (fringe)
for (const [name, t] of Object.entries(themes)) {
  const [x, y, w, h] = t.box;
  const side = Math.max(w, h) - 2 * inset;
  const cx = x + w / 2, cy = y + h / 2;
  const crop = `${side}x${side}+${Math.round(cx - side / 2)}+${Math.round(cy - side / 2)}`;
  const r = Math.round(side * 0.235);
  const mask = ['(', '-size', `${side}x${side}`, 'xc:black', '-fill', 'white',
    '-draw', `roundrectangle 0,0 ${side - 1},${side - 1} ${r},${r}`, ')'];
  // Remove saturated cutout debris only in the perimeter, never in the shield.
  const edge = '(i<w*.13||i>w*.87||j<h*.06||j>h*.94)';
  const debris = '((r>.8&&g>.8&&b<.4)||(r>.8&&g<.3&&b<.4)||(r<.4&&g>.85&&b<.4)||(r>.8&&b>.8&&g<.3)||(r<.12&&g<.12&&b<.12))';
  const tile = ['magick', resolve(src, t.file), '-crop', crop, '+repage', '-alpha', 'off', ...mask,
    '-alpha', 'off', '-compose', 'CopyOpacity', '-composite',
    '-channel', 'A', '-fx', `${edge}&&${debris}?0:a`, '+channel'];
  const run = a => execFileSync(a[0], a.slice(1));
  run([...tile, '-resize', '512x512', '-strip', '-define', 'png:compression-level=9', `PNG32:${out}/logo-${name}.png`]);
  run([...tile, '-resize', '1024x1024', '-compose', 'Over', '-background', t.fill, '-flatten', '-alpha', 'off', '-strip',
    `PNG24:${out}/app-icon-${name}.png`]);
}
console.log('logos prepared');
