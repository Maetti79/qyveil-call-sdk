import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { mkdtemp, copyFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const ios = path.join(root, 'modules/qyveil-ratchet-probe/ios');
const dictionary = path.join(ios, 'Resources/bip39-english.txt');
const bytes = readFileSync(dictionary);
assert.equal(createHash('sha256').update(bytes).digest('hex'), '2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda');
const words = bytes.toString('utf8').trim().split('\n');
assert.equal(words.length, 2048);
assert.equal(new Set(words).size, 2048);
assert.deepEqual([...words].sort(), words);
const source = readFileSync(path.join(ios, 'WalletRecovery.swift'), 'utf8');
assert.ok(source.includes('SecRandomCopyBytes(kSecRandomDefault, 32'));
assert.ok(source.includes('CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA512), 2048'));
assert.ok(source.includes('[UInt32(44), 148, 0]'));
assert.ok(source.includes('guard try mnemonic(entropy: entropy, words: words) == input'));
assert.ok(!/URLSession|UserDefaults|UIPasteboard|Promise|print\(/.test(source));
assert.ok(readFileSync(path.join(ios, 'QyveilRatchetProbe.podspec'), 'utf8').includes("'QyveilWalletRecovery' => ['Resources/bip39-english.txt']"));
console.log('PASS native recovery source/resource contracts; dictionary pinned and local. Not a runtime derivation test.');
if (process.platform !== 'darwin') {
  if (process.argv.includes('--require-apple')) throw Error('Apple host required: recovery runtime suite NOT RUN.');
  console.log('NOT RUN: CryptoKit/CommonCrypto SEP5/BIP39 runtime vectors; macOS required.');
} else {
  const dir = await mkdtemp(path.join(tmpdir(), 'qyveil-recovery-'));
  try {
    await copyFile(path.join(root, 'scripts/fixtures/WalletRecoveryTests.swift'), path.join(dir, 'main.swift'));
    const binary = path.join(dir, 'test');
    const compile = spawnSync('xcrun', ['swiftc', path.join(ios, 'WalletRecovery.swift'), path.join(dir, 'main.swift'), '-o', binary], {
      encoding: 'utf8', timeout: 120000,
    });
    assert.equal(compile.status, 0, compile.stderr);
    const run = spawnSync(binary, [dictionary], { encoding: 'utf8', timeout: 120000 });
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    console.log(run.stdout.trim());
  } finally { await rm(dir, { recursive: true, force: true }); }
}
