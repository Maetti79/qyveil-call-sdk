import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const src = read('constants/colors.ts');
const block = name => { const m = src.match(new RegExp(`const ${name}[^{]*\\{([\\s\\S]*?)\\n\\};`)); assert.ok(m, name); return Object.fromEntries([...m[1].matchAll(/(\w+): '(#[0-9A-F]{6})'/gi)].map(x => [x[1], x[2]])); };
const navy = block('navy'), sand = block('sand');
assert.deepEqual(Object.keys(sand).sort(), Object.keys(navy).sort(), 'palette shape identical');
assert.match(src, /DEFAULT_THEME: ThemeName = 'navy'/, 'Navy default');
assert.equal(navy.background, '#0B1F3B'); assert.equal(sand.background, '#F9F5EA');
const lum = h => { const c = [1,3,5].map(i => parseInt(h.slice(i,i+2),16)/255).map(v => v <= .03928 ? v/12.92 : ((v+.055)/1.055)**2.4); return .2126*c[0]+.7152*c[1]+.0722*c[2]; };
const ratio = (a,b) => { const [x,y] = [lum(a),lum(b)].sort((p,q)=>q-p); return (x+.05)/(y+.05); };
for (const [n,p] of [['navy',navy],['sand',sand]]) {
  for (const [fg,bg] of [['foreground','background'],['foreground','card'],['foreground','secondary'],['mutedForeground','background'],['mutedForeground','secondary'],
    ['primary','background'],['primaryForeground','primary'],['destructive','background'],['destructive','dangerSurface'],['destructiveForeground','destructive'],
    ['receiveForeground','receive'],['receive','background'],['foreground','receiveSurface'],['foreground','sendSurface'],['foreground','messageOutgoing'],['qrForeground','qrBackground']])
    assert.ok(ratio(p[fg],p[bg]) >= 4.5, `${n} ${fg}/${bg} ${ratio(p[fg],p[bg]).toFixed(2)}`);
  assert.notEqual(p.sendBorder, p.receiveBorder, `${n} direction distinction`);
}
const store = read('lib/theme-store.ts');
assert.match(store, /AsyncStorage\.setItem\(THEME_KEY/); assert.match(store, /queue = run\.catch/, 'serialized writes');
assert.match(store, /typeof native\?\.setStyleTheme === 'function'/, 'old builds guarded');
assert.ok(!/SecureStore|pin|vault/i.test(store.replace(/PIN, keys, vault/,'')), 'no security state');
assert.ok(!/useColorScheme/.test(read('hooks/useColors.ts')), 'independent of OS appearance');
const layout = read('app/_layout.tsx');
assert.match(layout, /!themeReady\) return null/, 'theme loads before first screen');
assert.ok(!/key=\{theme/.test(layout), 'no remount on theme change');
assert.match(layout, /Appearance\.setColorScheme\(theme === 'sand' \? 'light' : 'dark'\)/,
  'native system UI follows the app-local design');
assert.match(read('app/(tabs)/settings.tsx'), /<ThemeSettings \/>/);
assert.match(read('components/ThemeSettings.tsx'), /Design Sand[\s\S]*Sand design|Sand design[\s\S]*Design Sand/);
const ws = read('modules/qyveil-ratchet-probe/ios/WalletStyle.swift');
assert.match(ws, /static var canvas: UIColor \{ pick\(0x0B1F3B, 0xF9F5EA\) \}/);
assert.match(read('modules/qyveil-ratchet-probe/ios/QyveilRatchetProbeModule.swift'), /Function\("setStyleTheme"\)/);
const logo = read('components/ThemedLogo.tsx');
assert.ok(logo.includes("require('@/assets/images/logo-navy.png')") && logo.includes("require('@/assets/images/logo-sand.png')"), 'supplied logos');
assert.match(logo, /useThemeName\(\)/); assert.ok(!/Georgia|react-native-svg/.test(logo), 'raster art only');
assert.match(logo, /accessibilityLabel="Qyveil"/); assert.match(logo, /borderRadius: radius/);
const png = p => { const b = readFileSync(new URL('../' + p, import.meta.url)); assert.equal(b.toString('latin1', 1, 4), 'PNG'); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), type: b[25], size: b.length }; };
for (const t of ['navy', 'sand']) {
  const i = png(`assets/images/app-icon-${t}.png`); assert.deepEqual([i.w, i.h, i.type], [1024, 1024, 2], `${t} app icon opaque RGB 1024`);
  const l = png(`assets/images/logo-${t}.png`); assert.deepEqual([l.w, l.h, l.type], [512, 512, 6], `${t} logo RGBA 512`);
  assert.ok(i.size < 2e6 && l.size < 6e5, `${t} modest size`);
}
for (const p of [navy, sand]) { assert.ok(ratio(p.icon, p.background) >= 4.5 && ratio(p.icon, p.card) >= 4.5, 'icon contrast'); assert.ok(ratio(p.icon, p.logoSurface) >= 4.5, 'Q contrast'); }
for (const f of ['ui', 'LockScreen', 'NearbyTransfer', 'ScreenCaptureGate'])
  assert.ok(!read(`components/${f}.tsx`).includes('icon.png') && read(`components/${f}.tsx`).includes('<ThemedLogo'), `${f} themed logo`);
console.log('theme tests ok');
