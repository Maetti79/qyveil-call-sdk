// Cheap local gate before spending an iOS build on disabled/unsafe live calls.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
const root = resolve(import.meta.dirname, '..');
const read = path => JSON.parse(readFileSync(resolve(root, path), 'utf8'));
const config = read('modules/qyveil-call-candidate/integration-build.json');
const failures = [];
if (!config.includeExperimentalLiveCalls) failures.push('Experimental live calls are intentionally disabled pending SDK qualification.');
try {
  const receipt = read('modules/qyveil-call-candidate/ios/Vendor/qualification.json');
  const patch = readFileSync(resolve(root, 'crypto/call-qualification/patches/preserve-discard-policy.diff'));
  if (receipt.localPatchSHA256 !== createHash('sha256').update(patch).digest('hex'))
    failures.push('Installed SDK does not contain the current truncated-frame hardening patch.');
  if (!receipt.mediaFrameTestsPassed || !receipt.truncatedFrameTestsPassed)
    failures.push('Required real frame-transformer / truncated-frame test evidence is missing.');
} catch { failures.push('No usable SDK qualification receipt is installed.'); }
if (failures.length) {
  console.error('NOT READY for an iOS live-call test build:\n- ' + failures.join('\n- '));
  console.error('Build and qualify the SDK first, import the verified candidate, then enable includeExperimentalLiveCalls.');
  process.exitCode = 1;
} else console.log('SDK/configuration live-call build preflight passed. Apple compile/link and two-device calls still require testing.');
