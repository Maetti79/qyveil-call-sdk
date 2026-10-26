# Device-bound PIN storage — fresh stores only

## Source design

The native storage capability is version 2. Old native binaries are rejected by
the JS unlock/change-PIN adapter, while locking remains supported.

- A random 32-byte vault key protects the existing Rust vault.
- The inner PIN envelope uses Argon2id and AES-256-GCM (version 2, 96-bit nonce). Previous XChaCha test data is not migrated.
- A separate random 32-byte device secret encrypts that envelope with CryptoKit
  AES-256-GCM and a fixed, versioned authentication context. CryptoKit generates
  the nonce. PIN changes reuse the device secret and generate a new PIN envelope.
- The secret and outer envelope are nonsynchronizing Keychain items with
  `kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly`.
- Neither the device secret nor the vault key is exposed to JavaScript.
- Missing/inaccessible secrets are errors, not a reason to generate replacements.
- No biometric unlock or recovery key is added.

## No migration

The user chose to delete test-device data explicitly. Existing 32-byte key
records and PIN-only envelopes are not imported or converted. A new store is
created only if both the envelope and the store directory are absent. A directory
without its envelope is rejected. No cleanup or deletion runs automatically.

Fresh setup creates the encrypted database before committing the envelope. If
setup is interrupted at that point, the leftover directory is deliberately
rejected on retry; explicit deletion is required. There is no plaintext-key
Keychain fallback. A device secret left over before database creation may be
reused only when no dependent store or envelope exists.

Use the app's explicitly confirmed local-data deletion, rather than assuming
uninstalling removes Keychain items. Production erasure removes the vault and
envelope before removing the device secret; isolated-lab deletion does not remove
the production secret.

## Consequences

The app PIN and the iPhone device code are different. An iPhone device code is
required. Removing it invalidates passcode-bound Keychain items. Losing this
device or its device secret means the messages cannot be recovered using only
the app PIN. Changing an existing device code is not the same as removing it.
There is no server recovery, transfer or backup-restore promise.

## Verification boundary

`node scripts/test-device-binding.mjs` exercises the real JS adapter and checks
native source contracts. It does not compile Swift or execute Apple's Keychain.
The Rust PIN-envelope tests cover the unchanged inner layer, not CryptoKit.

A new Replit-managed iPhone build is required. Do not describe this source change
as validated on an installed TestFlight binary. Run the following with disposable
test data, and record the exact app/build and iOS version:

1. Explicitly delete old test data. With a device code configured, create a fresh
   eight-digit app PIN, pair, send/read, terminate and reopen.
2. Wrong PIN fails. Correct PIN works. Change app PIN; old PIN fails, new PIN
   opens the existing messages. No biometric bypass appears.
3. Without a device code, fresh creation fails visibly; no weaker Keychain class
   or plaintext vault-key fallback is written.
4. In a disposable QA build, remove the device secret while preserving the
   envelope. Correct PIN must fail; the secret must not be regenerated.
5. Tamper with the outer envelope; opening fails without changing stored state.
6. Lock/background during fresh setup or PIN change. No stale completion grants
   access. Interrupt between database creation and envelope commit; retry fails
   closed and only explicit deletion enables fresh setup.
7. Inspect Keychain attributes for both records: passcode-set / this-device-only,
   nonsynchronizing. Keep secret bytes out of logs.
8. Only on a disposable device with expendable data: remove the device code.
   Confirm protected messages cannot be opened even after setting a code again.
9. Explicitly delete all local data and start fresh. Isolated-lab deletion alone
   must not affect production messages or their device secret.