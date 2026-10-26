# Optional Panic PIN

The Panic PIN is an eight-digit alternative **at login only**. Setup, replacement
and disabling require the normal PIN. The two PINs must differ.

After a valid Panic PIN:

1. Persist cleanup intent before deleting anything.
2. Delete pending, sent and read local message history across all contacts and
   reset aliases to `Contact 1, Contact 2, …` / `Kontakt 1, Kontakt 2, …`.
3. Clear local transport queues and pause Push. Retain routing identity/revisions
   so Push can be enabled again, without replacing the MLS pairing.
4. Open the app only after cleanup completes.

Pairing identities, verified fingerprints, MLS ratchet state, replay protection,
normal PIN and the configured Panic PIN remain. Non-message key-renewal control
packets required to finish an in-flight renewal are retained but excluded from
message history. No new encryption algorithm or cryptographic protocol is used.

## Failure and privacy boundaries

- Cleanup intent survives interruption. The next valid normal or Panic login
  completes the pending cleanup before showing content.
- Storage errors do **not** automatically destroy pairings. The ordinary explicit
  full-reset function remains available if recovery cannot complete.
- Copies on other devices, exported/shared text, clipboard contents and backups
  are outside this local cleanup.
- This is application-level deletion, **not a guarantee of forensic flash
  erasure**. Preserving pairing storage means the vault key remains. A modified
  client or an adversary with previously copied storage and extracted device
  secrets is outside this feature's protection.
- Native proof uses the existing device-bound PIN envelope and shared native
  attempt limiter. The alternate envelope never exports a key to JavaScript.
  Administrative proof does not accept the Panic PIN.
- The browser remains a development peer with weaker storage protection.

## Release acceptance

The new native adapter and rebuilt engine require a new signed iOS build.
Physical iPhone acceptance must verify configuring/disabling, wrong-PIN behavior,
normal-PIN preservation, names/history cleanup, pairings and subsequent messaging,
Push re-enabling, and termination during cleanup. Host Rust tests, Swift syntax
checks and browser tests do not replace those signed-device checks.
