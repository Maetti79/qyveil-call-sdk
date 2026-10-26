import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const swift = process.env.SWIFTC_BIN ?? 'swiftc';
const audio = await readFile(new URL('../modules/qyveil-ratchet-probe/ios/QyveilAudioModule.swift', import.meta.url), 'utf8');
assert.match(audio, /^@_implementationOnly import QyveilAudioCore$/m);
assert.doesNotMatch(audio, /^import QyveilAudioCore$/m);

const dir = await mkdtemp(join(tmpdir(), 'qyveil-private-native-import-'));
try {
  const hidden = join(dir, 'private-codec');
  const output = join(dir, 'consumer-search-path');
  await mkdir(hidden); await mkdir(output);
  await writeFile(join(hidden, 'codec.h'), 'int qaudio_capacity(void);\n');
  await writeFile(join(hidden, 'module.modulemap'), 'module QyveilAudioCore { header "codec.h" export * }\n');
  const module = join(dir, 'Native.swift'), consumer = join(dir, 'Consumer.swift');
  await writeFile(consumer, 'import QyveilNativeImportProbe\nlet capacity: Int32 = audioCapacity()\n');
  const buildArgs = ['-emit-module', '-module-name', 'QyveilNativeImportProbe',
    '-Xcc', `-fmodule-map-file=${join(hidden, 'module.modulemap')}`,
    module, '-emit-module-path', join(output, 'QyveilNativeImportProbe.swiftmodule')];
  const run = args => {
    const result = spawnSync(swift, args, { encoding: 'utf8' });
    if (result.error) throw new Error(`Host Swift compiler unavailable: ${result.error.message}. Set SWIFTC_BIN.`);
    return result;
  };
  const build = async importLine => {
    await writeFile(module, `${importLine}\npublic func audioCapacity() -> Int32 { qaudio_capacity() }\n`);
    const result = run(buildArgs);
    assert.equal(result.status, 0, result.stderr);
  };
  await build('import QyveilAudioCore');
  const broken = run(['-typecheck', '-I', output, consumer]);
  assert.notEqual(broken.status, 0, 'Ordinary import must reproduce the leaked private C module dependency');
  assert.match(broken.stderr, /missing required module 'QyveilAudioCore'/);

  await build('@_implementationOnly import QyveilAudioCore');
  const fixed = run(['-typecheck', '-I', output, consumer]);
  assert.equal(fixed.status, 0, fixed.stderr);
  console.log('PASS: real host Swift module emission reproduces missing QyveilAudioCore for a separate consumer; implementation-only import fixes it without exposing the private module map. Not an Apple build or device test.');
} finally {
  await rm(dir, { recursive: true, force: true });
}
