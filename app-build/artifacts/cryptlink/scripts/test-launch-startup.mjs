import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Exercise the real dev command without authentication, network calls or Metro.
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const command = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts.dev;
const scratch = mkdtempSync(join(tmpdir(), 'qyveil-launch-startup-'));
try {
  const bin = join(scratch, 'bin');
  mkdirSync(bin);
  const pnpm = join(bin, 'pnpm');
  writeFileSync(pnpm, `#!/bin/sh
if [ "$1 $2 $3" = "exec create-launch login" ]; then
  test -d "$HOME/.expo" || exit 91
  printf 'login-directory-ready\\n'
  exit "$FAKE_LOGIN_EXIT"
fi
if [ "$1 $2 $3" = "exec expo start" ]; then
  printf 'metro-started\\n'
  exit 0
fi
exit 92
`);
  chmodSync(pnpm, 0o755);
  for (const [name, session, loginExit, expected] of [
    ['fresh-home', 'test-session', '0', 'login-directory-ready\nmetro-started\n'],
    ['login-failure', 'test-session', '23', 'login-directory-ready\nmetro-started\n'],
    ['no-session', '', '0', 'metro-started\n'],
  ]) {
    // An intentionally missing HOME directory reproduces first-start behavior.
    const result = execFileSync('/bin/sh', ['-c', command], {
      cwd: root,
      encoding: 'utf8',
      timeout: 5000,
      env: {
        PATH: `${bin}:/usr/bin:/bin`,
        HOME: join(scratch, name),
        REPLIT_EXPO_SESSION_SECRET: session,
        FAKE_LOGIN_EXIT: loginExit,
        PORT: '12345',
      },
    });
    assert.equal(result, expected, name);
    console.log(`PASS ${name}`);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
