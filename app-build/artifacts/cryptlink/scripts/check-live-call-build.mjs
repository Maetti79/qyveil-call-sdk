// Cheap local gate before spending an iOS build on disabled/unsafe live calls.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
const root = resolve(import.meta.dirname, '..');
const read = path => JSON.parse(readFileSync(resolve(root, path), 'utf8'));
const config = read('modules/qyveil-call-candidate/integration-build.json');
const failures = [];
if (!config.includeExperimentalLiveCalls) failures.push('Experimental live calls are intentionally disabled pending SDK qualification.');
try {
  const vendor = resolve(root, 'modules/qyveil-call-candidate/ios/Vendor');
  const pins = read('crypto/call-qualification/candidate-lock.json');
  const installedPin = read('modules/qyveil-call-candidate/ios/Vendor/candidate-lock.json');
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const equal = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
  if (!equal(pins, installedPin)) throw new Error('Candidate source pin changed');
  let expectedInventory = pins.fileInventorySHA256;
  const metadata = ['candidate-lock.json', 'file-sha256.json'];
  if (existsSync(resolve(vendor, 'build-package-lock.json'))) {
    const profile = read('crypto/call-qualification/build-package-lock.json');
    const installed = read('modules/qyveil-call-candidate/ios/Vendor/build-package-lock.json');
    if (!equal(profile, installed) || profile.schema !== 1 || profile.profile !== 'no-debug-symbols' ||
        profile.qualifiedBundleSHA256 !== pins.bundleSHA256 ||
        profile.qualifiedInventorySHA256 !== pins.fileInventorySHA256 ||
        profile.executableBytesChanged !== false || profile.releaseReady !== false)
      throw new Error('Reduced SDK profile changed');
    if (hash(readFileSync(resolve(vendor, 'qualified-file-sha256.json'))) !== pins.fileInventorySHA256)
      throw new Error('Original qualified inventory changed');
    expectedInventory = profile.buildInventorySHA256;
    metadata.push('qualified-file-sha256.json', 'build-package-lock.json');
  }
  const bytes = readFileSync(resolve(vendor, 'file-sha256.json'));
  if (hash(bytes) !== expectedInventory) throw new Error('SDK inventory changed');
  const inventory = JSON.parse(bytes);
  const actual = [];
  function walk(directory, prefix = '') {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const name = prefix + entry.name;
      if (entry.isSymbolicLink()) throw new Error('SDK symlinks are forbidden');
      if (entry.isDirectory()) walk(resolve(directory, entry.name), name + '/');
      else if (entry.isFile()) actual.push(name);
      else throw new Error('SDK non-regular entry');
    }
  }
  walk(vendor);
  if (JSON.stringify(actual.sort()) !== JSON.stringify([...Object.keys(inventory), ...metadata].sort()))
    throw new Error('SDK files are missing or untracked');
  for (const [name, expected] of Object.entries(inventory)) {
    const path = resolve(vendor, name);
    if (!path.startsWith(vendor + '/') || hash(readFileSync(path)) !== expected)
      throw new Error('SDK file changed: ' + name);
  }
  const receipt = read('modules/qyveil-call-candidate/ios/Vendor/qualification.json');
  const patch = readFileSync(resolve(root, 'crypto/call-qualification/patches/preserve-discard-policy.diff'));
  if (receipt.localPatchSHA256 !== createHash('sha256').update(patch).digest('hex'))
    failures.push('Installed SDK does not contain the current truncated-frame hardening patch.');
  if (!receipt.mediaFrameTestsPassed || !receipt.truncatedFrameTestsPassed)
    failures.push('Required real frame-transformer / truncated-frame test evidence is missing.');
} catch (error) { failures.push('SDK cache verification failed: ' + error.message); }
if (failures.length) {
  console.error('NOT READY for an iOS live-call test build:\n- ' + failures.join('\n- '));
  console.error('Build and qualify the SDK first, import the verified candidate, then enable includeExperimentalLiveCalls.');
  process.exitCode = 1;
} else console.log('SDK/configuration live-call build preflight passed. Apple compile/link and two-device calls still require testing.');
