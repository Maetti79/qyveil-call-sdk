# Local storage: AES-256-GCM

Source change: 23 October 2026. Applies to new builds, not retroactively to
already installed TestFlight binaries.

## Scope

- Native SQLite state and separately keyed readable archives: AES-256-GCM.
- Native PIN key envelope: AES-256-GCM, wrapping version 2.
- Local application vault and encrypted application records: AES-256-GCM,
  wrapping version 2.
- The browser development peer uses the same Rust archive encryption; its
  outer IndexedDB snapshot already used WebCrypto AES-256-GCM. Snapshot
  versions advance to reject previous archive formats.
- MLS ciphersuite, X-Wing key establishment, ML-DSA signatures and transport
  control AEAD are unchanged. XChaCha20-Poly1305 remains where required by the
  existing transport format; it has not been globally replaced.

## Preserved protections

Keys remain 256 bits. Each encryption obtains a fresh 96-bit nonce from the
platform CSPRNG and includes the 128-bit authentication tag. The PIN wrapper
also uses a fresh 128-bit salt with unchanged Argon2id v1.3 parameters:
64 MiB, three passes, parallelism one. Versioned associated data separates
storage purposes, contacts and records. No fallback random source is used.

The native storage envelope has an explicit `QVST`/version-3 header.
Old blobs, wrong keys, altered nonces/tags, wrong associated data and malformed
records are rejected. Production keys are neither logged nor exposed through
the Expo bridge. RustCrypto AES/GHASH key-state zeroization is enabled.

The additional device-bound AES-256-GCM envelope, device-only Keychain policy,
PIN-only unlock, SQLite commit-before-output and rollback witnesses remain
in place. Encryption is not a claim of secure flash erasure or protection
against an already compromised unlocked device.

## Hardware acceleration

The iOS arm64 and Apple Silicon simulator builds explicitly enable the ARMv8
AES target feature for RustCrypto. This is a build property, not a measured
performance result or a signed-device test. The browser remains a development
environment and does not gain iOS Keychain or device-bound security.

## No migration

The owner approved losing the existing data on the two test iPhones.
Old stores and PIN envelopes are not decrypted through a compatibility path,
converted, or automatically erased on failure.

Before installing the new build, explicitly reset the old test data using
the app. Uninstalling alone may leave Keychain entries. Set a new eight-digit
PIN and pair the devices again. Browser test data also needs an explicit reset.

## Verification

Rust tests cover a NIST AES-256-GCM known-answer vector, authenticated storage
roundtrips, wrong-key/context rejection, mutation/truncation, genuine old
XChaCha blob/database rejection without replacing the old marker, PIN-envelope
tampering and existing transaction/ratchet regressions.

Application-vault tests compare ciphertext against Node's independent
AES-256-GCM implementation and reject invalid key/nonce lengths and old
XChaCha envelopes. Real Rust/WASM interoperation and worker commit/recovery
tests check that storage changes do not change the messaging protocol.

Final Apple SDK compilation/linking and signed-iPhone checks of fresh setup,
restart, PIN change, lock/unlock, interrupted saves and rollback rejection
remain necessary; workspace tests are not device evidence.
