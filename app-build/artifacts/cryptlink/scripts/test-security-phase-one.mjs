// Reproducible host verification only. Real Apple Keychain, camera provenance,
// physical power loss and malicious-human/SAS qualification remain separate.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const checks = [
  'test-native-freshness.mjs',
  'test-native-audit-fixes.mjs',
  'test-panic-pin.mjs',
  'test-qr-pairing.mjs',
  'test-nearby-pairing.mjs',
  'test-pairing-link-format.mjs',
  'test-remote-pairing.mjs',
  'test-remote-pairing-contacts.mjs',
  'test-remote-pairing-input.mjs',
  'test-browser-commit.mjs',
];
const cwd = fileURLToPath(new URL('../', import.meta.url));
for (const name of checks) {
  console.log(`\nPHASE 1: ${name}`);
  const result = spawnSync(process.execPath, [`scripts/${name}`], {
    cwd, stdio: 'inherit', env: process.env,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    console.error(`FAIL: ${name}`);
    process.exit(result.status || 1);
  }
}
console.log('\nPASS: all 10 phase-one host suites. Native source assertions and browser MLS tests are not signed-iPhone evidence.');
