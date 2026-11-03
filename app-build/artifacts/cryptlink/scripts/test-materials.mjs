import { readFileSync } from 'node:fs'; import assert from 'node:assert/strict';
const r = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const m = r('components/Material.tsx'), ui = r('components/ui.tsx');
assert.match(m, /pointerEvents: 'none'/); assert.match(m, /accessible: false/); assert.match(m, /no-hide-descendants/);
assert.match(m, /createContext\(false\)/, 'material defaults off');
assert.match(ui, /material = false/, 'Screen opt-in default false');
assert.match(ui, /<MaterialScope enabled=\{material\}>/);
assert.match(ui, /material && <MaterialLayer kind="surface"/); assert.match(ui, /material && <MaterialLayer kind="action"/);
for (const s of ["header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, minHeight: 56, paddingVertical: 6, gap: 10 }",
  "card: { padding: 18, borderRadius: tokens.radius.lg, borderWidth: 1, gap: 12 }",
  "action: { minHeight: tokens.touch.button, borderRadius: tokens.radius.md + 2, paddingHorizontal: 20, paddingVertical: 14,"]) assert.ok(ui.includes(s), 'geometry unchanged: ' + s);
assert.doesNotMatch(m, /fontSize|fontFamily|Animated/);
assert.match(r('components/LockScreen.tsx'), /<Screen material background=\{<LoginBackground \/>\}>/);
assert.match(r('app/(tabs)/settings.tsx'), /bottom=\{false\} material>/);
assert.match(r('components/WalletHome.tsx'), /material>/); assert.match(r('app/wallet-manage.tsx'), /material>/);
assert.match(r('components/RatchetScreen.tsx'), /material=\{!chat && !notes\}/, 'chat and personal notes excluded');
const lock = r('components/LockScreen.tsx'); assert.doesNotMatch(lock.slice(lock.indexOf('testID="app-pin"'), lock.indexOf('/>', lock.indexOf('testID="app-pin"'))), /material/i);
console.log('materials ok');
