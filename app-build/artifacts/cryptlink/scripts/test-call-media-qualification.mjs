import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-call-api-'));
const script = fileURLToPath(new URL('./qualify-call-media.mjs', import.meta.url));
const cryptor = '-initWithFactory:(id)factory rtpSender:(id)sender;\n-initWithFactory:(id)factory rtpReceiver:(id)receiver;';
const discard = '-initWithRatchetSalt:(id)salt discardFrameWhenCryptorNotReady:(BOOL)discard;';
async function inspect(name, files) {
  const zip = path.join(dir, `${name}.zip`);
  const made = spawnSync('python3', ['-c', `
import sys, json, zipfile
with zipfile.ZipFile(sys.argv[1], 'w') as z:
    for name, text in json.loads(sys.argv[2]).items():
        z.writestr('Test.xcframework/ios-arm64/Test.framework/Headers/' + name, text)
`, zip, JSON.stringify(files)], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  const run = spawnSync(process.execPath, [script, zip], { encoding: 'utf8' });
  assert.ok([0, 2].includes(run.status), run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.releaseReady, false, 'API inspection must never approve a release');
  assert.equal(result.evidence, 'public-header-inspection-only');
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
  return { result, exit: run.status };
}
try {
  const missing = await inspect('missing', { 'RTCCryptoOptions.h': 'sframeRequireFrameEncryption' });
  assert.equal(missing.exit, 2);
  assert.equal(missing.result.reason, 'missing-public-frame-cryptor-api');

  const old = await inspect('old-provider', {
    'RTCFrameCryptor.h': cryptor, 'RTCFrameCryptorKeyProvider.h': discard,
  });
  assert.equal(old.result.frameSenderAPI, true);
  assert.equal(old.result.frameReceiverAPI, true);
  assert.equal(old.exit, 2);
  assert.equal(old.result.reason, 'missing-explicit-frame-key-size-api');

  const sizeOnly = await inspect('without-discard', {
    'RTCFrameCryptor.h': cryptor, 'RTCFrameCryptorKeyProvider.h': '-initWithKeySize:(int)keySize;',
  });
  assert.equal(sizeOnly.result.explicitKeySizeAPI, false, 'a different selector is not the inspected initializer');

  const noDiscard = await inspect('missing-discard', {
    'RTCFrameCryptor.h': cryptor, 'RTCFrameCryptorKeyProvider.h': '-initWithRatchetSalt:(id)salt keySize:(int)keySize;',
  });
  assert.equal(noDiscard.result.explicitKeySizeAPI, true);
  assert.equal(noDiscard.exit, 2);
  assert.equal(noDiscard.result.reason, 'missing-explicit-not-ready-discard-api');

  const candidate = await inspect('candidate', {
    'RTCFrameCryptor.h': cryptor,
    'RTCFrameCryptorKeyProvider.h': `${discard}\n-initWithRatchetSalt:(id)salt keySize: ( int ) keySize;`,
  });
  assert.equal(candidate.exit, 0);
  assert.equal(candidate.result.nativeAPICandidate, true);
  assert.equal(candidate.result.reason, 'native-api-candidate-needs-build-and-crypto-tests');

  const bad = spawnSync(process.execPath, [script, path.join(dir, 'absent.zip')], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /inspection failed/);
  console.log('PASS: missing APIs, old provider, explicit-size and discard gates, header-only candidate and failed inspection.');
  console.log('Fixtures test the qualification tool, not native encryption or iPhone behavior.');
} finally {
  await rm(dir, { recursive: true, force: true });
}
