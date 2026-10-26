# PIN-protected message storage

The native real-message store wraps its random 256-bit storage key using
Argon2id (v19, 64 MiB, 3 passes, parallelism 1, random 16-byte salt) and
AES-256-GCM (random 12-byte nonce, version 2, versioned associated data).
An additional AES-256-GCM device envelope binds this PIN envelope to a
separate random device secret in `WhenPasscodeSetThisDeviceOnly` Keychain storage.
Neither raw storage keys nor the derived wrapping key cross the Expo bridge.
The Expo bridge necessarily accepts the PIN; JavaScript strings cannot be
reliably wiped. A compromised unlocked process is not covered by this design.

There is no migration from XChaCha test stores or older PIN envelopes.
They are rejected without overwriting existing records or silently resetting.
Use the app's explicit reset on test devices; uninstalling alone may retain
Keychain records. Contacts must be paired again after that reset.
PIN changes atomically replace the wrapping record, not the database.

Manual lock and native background notification revoke the in-memory owner.
Read-dialog cancellation does not unlock a store or re-read a raw Keychain key.
Face ID cannot unlock. New and changed PINs require eight ASCII digits.
Six-digit PINs and previous wrapping versions are not accepted.

Scope: current native ratchet message store. Historical old-format stores are
preserved, NOT re-encrypted by this change. Browser preview is still temporary
and does not implement or demonstrate native Keychain/PIN protection.

This is not recovery, rollback protection, or protection against an attacker
who captured an earlier unwrapped storage key. There is no recovery of the
message key after losing the PIN. Reset explicitly deletes data.

Verification required before production security claims:
- Final Swift/CocoaPods compilation and iPhone execution.
- Confirm previous XChaCha stores are rejected; explicit reset permits fresh setup.
- Force termination before/after Keychain replacement and settings write.
- Wrong PIN, changed PIN, restart, background during KDF, manual lock, reset.
- Measure Argon2 latency/memory on the oldest supported iPhone.

Rust wrapping/engine tests and cross-compiled archives are not substitutes for
the above native integration checks.