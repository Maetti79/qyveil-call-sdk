// Deterministic cleanup of supplied login shield art (ImageMagick 7). Originals untouched.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const root = new URL('../../../', import.meta.url).pathname, out = new URL('../assets/images/', import.meta.url).pathname;
const SRC = {
  navy: 'attached_assets/ChatGPT-Bild_2._Nov._2026,_11_03_44-1_1793613834392.png',
  sand: 'attached_assets/ChatGPT-Bild_2._Nov._2026,_11_03_46-2_1793613834391.png',
};
const m = a => execFileSync('magick', a, { stdio: ['ignore', 'pipe', 'inherit'] });
const t = mkdtempSync(join(tmpdir(), 'loginlogo-'));
for (const [n, rel] of Object.entries(SRC)) {
  const src = join(root, rel), a = join(t, n + '-a.png'), mask = join(t, n + '-m.png');
  // 1) sand: drop saturated red/pure-yellow cutout debris by exact color fuzz (gold stays).
  const pre = n === 'sand' ? ['-fuzz', '12%', '-fill', 'none', '-opaque', '#ff0000', '-opaque', '#ffff00'] : [];
  m([src, '-alpha', 'on', ...pre, a]);
  // 2) binary alpha mask, remove opaque islands <3000px (the shield + Q), holes stay holes.
  m([a, '-alpha', 'extract', '-threshold', '40%', '-define', 'connected-components:area-threshold=3000',
     '-define', 'connected-components:mean-color=true', '-connected-components', '8',
     '-threshold', '50%', '-morphology', 'Erode', 'Disk:1.5', '-blur', '0x0.7', mask]);
  // 3) multiply original alpha by mask, trim tight, square 512 RGBA.
  const am = join(t, n + '-am.png');
  m([a, '-alpha', 'extract', mask, '-compose', 'Multiply', '-composite', am]);
  m([a, am, '-compose', 'CopyAlpha', '-composite',
     '-compose', 'Over', '-trim', '+repage', '-resize', '504x504', '-background', 'none', '-gravity', 'center', '-extent', '512x512',
     '-strip', '-define', 'png:color-type=6', join(out, `login-logo-${n}.png`)]);
}
rmSync(t, { recursive: true, force: true });
console.log('login logos ok');
