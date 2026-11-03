// Executes the actual Ruby podspec under a strict evaluator fixture, NOT a
// CocoaPods installation, Apple compilation, or a signed-device test.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const root = new URL('../', import.meta.url);
const ruby = process.env.RUBY_BIN || 'ruby';
const fixture = await mkdtemp(path.join(tmpdir(), 'qyveil-pod-package-'));
try {
  const moduleDir = path.join(fixture, 'modules/qyveil-ratchet-probe/ios');
  const crate = path.join(fixture, 'crypto/olm-qualification');
  await mkdir(moduleDir, { recursive: true });
  await mkdir(path.join(crate, 'src'), { recursive: true });
  for (const file of ['QyveilRatchetProbe.podspec', 'verify_native_package.rb']) {
    await copyFile(new URL(`modules/qyveil-ratchet-probe/ios/${file}`, root), path.join(moduleDir, file));
  }
  const inputs = { 'Cargo.toml': 'locked crate', 'Cargo.lock': 'locked dependencies', 'src/pq.rs': 'current engine' };
  const sha = data => createHash('sha256').update(data).digest('hex');
  const record = { source_sha256: {}, files: {} };
  for (const [name, content] of Object.entries(inputs)) {
    await writeFile(path.join(crate, name), content);
    record.source_sha256[name] = sha(content);
  }
  const variants = ['ios-arm64', 'ios-arm64-simulator'];
  const archive = variant => path.join(moduleDir, 'QyveilOlm.xcframework', variant, 'libqyveil_olm_qualification.a');
  const marker = Buffer.from('!<arch>\nFileStatus pending_file_version ProcessControl control_processing_version ReserveRenewal renewal_reservation_version');
  const evidence = () => writeFile(path.join(moduleDir, 'build-evidence.json'), JSON.stringify(record));
  for (const variant of variants) {
    await mkdir(path.dirname(archive(variant)), { recursive: true });
    await writeFile(archive(variant), marker);
    record.files[`${variant}/libqyveil_olm_qualification.a`] = sha(marker);
  }
  await evidence();
  const harness = `
require 'pathname'
module Pod
  class Spec
    def self.new
      instance = allocate
      yield instance
      instance
    end
    def method_missing(name, *args)
      return if name.to_s.end_with?('=') || name == :dependency
      raise "Unsupported podspec getter: #{name}"
    end
  end
end
# CocoaPods uses an evaluator binding that contains a Pathname called path.
# A same-named helper local in the podspec must not clobber it.
path = Pathname.new(ARGV.fetch(0))
saved = path
eval(File.read(path), binding, path.to_s)
raise 'CocoaPods evaluator path clobbered' unless path.equal?(saved) && path.basename.to_s.end_with?('.podspec')
puts 'podspec evaluated, evaluator path preserved'
`;
  const run = () => {
    const result = spawnSync(ruby, ['-e', harness, path.join(moduleDir, 'QyveilRatchetProbe.podspec')], { encoding: 'utf8' });
    if (result.error) throw result.error;
    return result;
  };
  assert.equal(run().status, 0);
  await writeFile(path.join(crate, 'src/pq.rs'), 'new engine');
  assert.match(run().stderr, /messaging core is stale/);
  assert.notEqual(run().status, 0);
  await writeFile(path.join(crate, 'src/pq.rs'), inputs['src/pq.rs']);
  for (const variant of variants) {
    await writeFile(archive(variant), 'old archive');
    const mismatch = run();
    assert.notEqual(mismatch.status, 0);
    assert.match(mismatch.stderr, /hash mismatch/);
    record.files[`${variant}/libqyveil_olm_qualification.a`] = sha('old archive');
    await evidence();
    const missing = run();
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /lacks the one-time capability/);
    const previousCapabilities = '!<arch>\nFileStatus pending_file_version';
    await writeFile(archive(variant), previousCapabilities);
    record.files[`${variant}/libqyveil_olm_qualification.a`] = sha(previousCapabilities);
    await evidence();
    const noControl = run();
    assert.notEqual(noControl.status, 0);
    assert.match(noControl.stderr, /lacks control-only processing/);
    const controlOnly = '!<arch>\nFileStatus pending_file_version ProcessControl control_processing_version';
    await writeFile(archive(variant), controlOnly);
    record.files[`${variant}/libqyveil_olm_qualification.a`] = sha(controlOnly);
    await evidence();
    const noReservation = run();
    assert.notEqual(noReservation.status, 0);
    assert.match(noReservation.stderr, /lacks renewal reservations/);
    await writeFile(archive(variant), marker);
    record.files[`${variant}/libqyveil_olm_qualification.a`] = sha(marker);
    await evidence();
  }
  await rm(path.join(moduleDir, 'build-evidence.json'));
  assert.notEqual(run().status, 0, 'Missing provenance must stop installation');
  await evidence();
  await writeFile(path.join(crate, 'src/new.rs'), 'new native input');
  assert.match(run().stderr, /messaging core is stale/);
  await rm(path.join(crate, 'src/new.rs'));
  assert.equal(run().status, 0);
  const actual = spawnSync(ruby, ['-r', new URL('modules/qyveil-ratchet-probe/ios/verify_native_package.rb', root).pathname,
    '-e', 'QyveilNativePackage.verify!(ARGV.fetch(0)); puts "actual native package matches sources"',
    new URL('modules/qyveil-ratchet-probe/ios/', root).pathname], { encoding: 'utf8' });
  if (actual.error) throw actual.error;
  assert.equal(actual.status, 0, actual.stderr);
  console.log('PASS: Ruby pod-install guard rejects stale sources, changed/missing evidence, both bad archives and forged capability claims; real archives match. Evaluator Pathname and setter-only podspec DSL preserved.');
  console.log('NOT VERIFIED: actual CocoaPods installation, Apple linking, signing or iPhone behavior.');
} finally {
  await rm(fixture, { recursive: true, force: true });
}
