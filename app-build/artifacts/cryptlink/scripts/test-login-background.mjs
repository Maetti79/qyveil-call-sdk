import { readFileSync, statSync, readdirSync } from 'node:fs'; import { execFileSync } from 'node:child_process'; import assert from 'node:assert/strict';
const u = f => new URL('../' + f, import.meta.url); const r = f => readFileSync(u(f), 'utf8');
for (const n of ['navy', 'sand']) {
  const f = `assets/images/login-${n}.jpg`, b = readFileSync(u(f));
  assert.ok(b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff, f + ' JPEG signature');
  assert.ok(statSync(u(f)).size < 400_000, f + ' modest size');
  let w = 0, h = 0;
  try { [w, h] = execFileSync('magick', ['identify', '-format', '%w %h', u(f).pathname]).toString().split(' ').map(Number); } catch {
    for (let i = 2; i < b.length;) { const m = b[i + 1]; if (m >= 0xc0 && m <= 0xc2) { h = b.readUInt16BE(i + 5); w = b.readUInt16BE(i + 7); break; } i += 2 + b.readUInt16BE(i + 2); }
  }
  assert.ok(w > 0 && w <= 1200 && h > w, f + ` dimensions ${w}x${h}`);
  assert.ok(!b.includes(Buffer.from('Exif')), f + ' metadata stripped');
}
const bg = r('components/LoginBackground.tsx');
assert.match(bg, /useThemeName/); assert.match(bg, /require\('@\/assets\/images\/login-navy\.jpg'\)/); assert.match(bg, /require\('@\/assets\/images\/login-sand\.jpg'\)/);
assert.match(bg, /pointerEvents="none"/); assert.match(bg, /accessible=\{false\}/); assert.match(bg, /no-hide-descendants/); assert.match(bg, /accessibilityElementsHidden/);
assert.match(bg, /resizeMode="cover"/); assert.match(bg, /<Image[^>]*style=\{\[StyleSheet\.absoluteFill, \{ width: '100%', height: '100%' \}\]\}[^>]*resizeMode="cover"/, 'image explicitly fills viewport, not intrinsic size'); assert.match(bg, /StyleSheet\.absoluteFill/);
const ui = r('components/ui.tsx'); assert.match(ui, /background\?: ReactNode/); assert.match(ui, /\{background \?\? \(material && <MaterialLayer kind="screen"/); assert.match(ui, /backgroundColor: c\.background/);
const lock = r('components/LockScreen.tsx');
assert.match(lock, /<Screen material background=\{<LoginBackground \/>\}>/); assert.match(lock, /paddingTop: 32, paddingBottom: 24/); assert.match(lock, /<ThemedLogo size=\{128\} variant="login" \/>/);
for (const n of ['navy', 'sand']) {
  const f = `assets/images/login-logo-${n}.png`, b = readFileSync(u(f));
  assert.ok(b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), f + ' PNG signature');
  assert.equal(b.readUInt32BE(16), 512, f + ' width'); assert.equal(b.readUInt32BE(20), 512, f + ' height');
  assert.equal(b[24], 8, f + ' bit depth'); assert.equal(b[25], 6, f + ' RGBA color type');
  assert.ok(statSync(u(f)).size < 400_000, f + ' modest size');
}
const logo = r('components/ThemedLogo.tsx');
assert.match(logo, /variant = 'app'/, 'default variant app'); assert.match(logo, /variant\?: 'app' \| 'login'/);
assert.match(logo, /require\('@\/assets\/images\/login-logo-navy\.png'\)/); assert.match(logo, /require\('@\/assets\/images\/login-logo-sand\.png'\)/);
assert.match(logo, /require\('@\/assets\/images\/logo-navy\.png'\)/); assert.match(logo, /require\('@\/assets\/images\/logo-sand\.png'\)/);
const users = [];
for (const d of ['components', 'app', 'app/(tabs)']) for (const f of readdirSync(u(d))) if (/\.tsx$/.test(f)) { const s = r(`${d}/${f}`); if (/LoginBackground/.test(s) && f !== 'LoginBackground.tsx') users.push(f); }
assert.deepEqual(users, ['LockScreen.tsx'], 'login background only on lock screen');
console.log('login background ok');
