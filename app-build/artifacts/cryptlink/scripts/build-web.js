// Browser messaging is development-only. Never package its UI or WASM.
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(__dirname, '..');
fs.rmSync(path.join(root, 'static-build/web'), { recursive: true, force: true });
console.log('Public website only; development browser app excluded from publish output.');