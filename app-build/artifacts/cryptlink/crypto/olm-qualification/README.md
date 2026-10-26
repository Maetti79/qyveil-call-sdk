# Full-MAC Olm qualification — not app integration

**Browser test peer:** See BROWSER-LAB.md for the implemented WebAssembly lab
and verified WASM/native-engine interoperability. Historical qualification
notes below predate that integration.

**Current status:** The normal iPhone messaging flow now uses this engine with
explicit user-approved experimental activation. See EXPERIMENTAL-MESSAGING.md.
Historical qualification notes below do not describe the current activation
state and do not constitute independent security approval.

## Current delivery: isolated test integration

The user approved a complete **test-data-only** iPhone flow and fresh pairing,
with no historical-message migration. It is now implemented separately from
normal conversations. See [ISOLATED-LAB.md](ISOLATED-LAB.md) for its actual
boundaries, evidence, limits and two-device acceptance checklist. Earlier
qualification notes below describe preceding stages, not production approval.

This isolated crate fixes the protocol selection at vodozemac 0.11.1 Olm
`SessionConfig::version_2()`, with the upstream
`experimental-session-config` feature. It does not implement a ratchet itself.
The dependency lockfile is committed. Do not use the prior third-party
truncated-MAC binaries with this crate.

## Run

Rust 1.89.0 and the wasm32-unknown-unknown standard library are required.
From the workspace root:

```sh
rustup run 1.89.0 cargo test --locked --manifest-path artifacts/cryptlink/crypto/olm-qualification/Cargo.toml --features native
rustup run 1.89.0 cargo build --locked --manifest-path artifacts/cryptlink/crypto/olm-qualification/Cargo.toml --features native --release
rustup run 1.89.0 cargo build --locked --manifest-path artifacts/cryptlink/crypto/olm-qualification/Cargo.toml --features web --target wasm32-unknown-unknown --release
```

The ordinary workspace Rust module may expose an older compiler. Use the
explicit rustup invocation above, rather than relaxing the dependency's MSRV.
On a fresh machine install that toolchain and target through the toolchain
manager first. Library operations themselves do not use a network.

## Bridge contract

The low-level `process` implementation is internal on native targets and exposed
only through `process_web` for isolated WASM qualification. Native UniFFI callers
use the opaque `NativeVault` object instead. Requests are tagged JSON; malformed,
duplicate recognized fields and unknown fields are rejected. An operation
returns only a candidate new state; the application must commit it atomically
with the message before displaying plaintext or releasing outbound ciphertext.

Operations: NewAccount, Outbound, Inbound, Encrypt, Decrypt. Inbound requires
the independently verified peer identity rather than trusting the identity
carried by the incoming packet. Session restoration rejects version 1.

The low-level WASM interface is intentionally **not a production secret-storage design**.
The serialized account/session values contain unencrypted key material and
cross the host-language boundary. Never log them, persist them unencrypted,
put them in a URL, or connect this prototype directly to the current vault.
Output plaintext and key strings cannot be reliably zeroized after crossing
language boundaries. Rust object cleanup does not prove erasure of all copies.

## What passing tests mean

The synthetic tests exercise full-MAC session establishment, replies, JSON
roundtrips, reordering, state restoration, duplicate rejection, wrong peer
identity, tampering, downgrade rejection and state preservation on errors.
They do not establish that every old secret has been erased.

Linux native-feature tests and a wasm32 build are not iPhone/Android runtime
verification or a browser roundtrip. A synthetic-only Expo module and Settings
action are now prepared. Swift glue has been generated, but not compiled
against an Apple SDK here. Apple static libraries are built; final app linking,
Kotlin/Android bindings, generated web JS and cross-target interoperability
still need qualification.

## Native store qualification

The native-only store now holds library pickles inside Rust and persists each
connection as one versioned AES-256-GCM-encrypted SQLite record. Session advancement,
prekey consumption, pending ciphertext, separate-key archives, replay tombstones
and prepared outbound packets participate in the same transaction. An output is
returned only after SQLite commit. SQLite is configured with FULL synchronous
mode and DELETE journaling; this is not a guarantee about flash erasure or OS
backup/snapshot copies.

Native import parses bounded ciphertext without decrypting it. Explicit native
read consumes the ratchet/prekey and archives under a distinct random archive
key; rereading uses that archive. Consumed packet tombstones survive deletion.
Resends use the stored operation id and exact packet; deleted outgoing operation
ids cannot be used to regenerate new packets.

Limits fail closed rather than evicting replay evidence: 1,024 records in each
outbox/pending/archive collection, 8,192 consumed-packet and retired-outgoing
records, 16 KiB plaintext, 24 KiB packet, 8 MiB serialized connection state.
These are qualification limits, not yet user-facing product rules.

Eleven Rust tests and a generated Python-to-native ABI roundtrip passed. The
tests include injected SQLite write failures, reopen/retry after a committed
operation, concurrent same-id preparation, wrong storage keys, archive rereads
and deletion/reimport. These are simulations, not physical power-loss tests.

To repeat the ABI check from this directory after a native release build:

```sh
rustup run 1.89.0 cargo run --locked --features bindings-tools --bin generate-bindings -- generate --library target/release/libqyveil_olm_qualification.so --language python --out-dir target/python --no-format
cp target/release/libqyveil_olm_qualification.so target/python/
python3 tools/test-native-boundary.py target/python
```

The native constructor's storage key/path must come only from a trusted native
adapter, never from an Expo JS API. The candidate Swift owner uses a separate
device-only Keychain item and private backup-excluded storage. Missing-key,
missing-database and locked-Keychain states do not silently reset the vault.
It has no exposed read method until native PIN/lifecycle grants are implemented.
Its Swift compilation and Keychain behavior are **unverified**.

### Replit-only build route

The user requires both development and iPhone builds to remain in Replit.
The former Mac-only script has been replaced by:

```sh
bash tools/build-replit-ios.sh
```

Apple targets use the OS sqlite3 library at final link time rather than building
SQLite's C amalgamation in Linux. `cargo rustc --crate-type staticlib` creates
ARM64 iPhone and ARM64 iOS Simulator archives without Xcode in the workspace.
Both builds succeeded. The packager checks Mach-O CPU/platform load commands,
generates an XCFramework layout and Swift bindings, and records binary/source
SHA-256 hashes. Dependency and Rust standard-library license notices are included.
Simulator support currently covers ARM64, not Intel.

The resulting local Expo module is automatically discovered by Expo's Apple
autolinking. It exposes **only a synthetic diagnostic**, without message, key,
PIN or filesystem inputs. Settings contains a DE/EN native-check action. It is
unavailable on web/Expo Go, and never falls back to pretending a native check
passed. Production message transport is unchanged.

On 2026-10-04, the user reported "IPhone test passed" in response to the
Replit-build/native-diagnostic instructions. This is user-reported evidence
that the diagnostic runs on an iPhone, not an independently observed build
log, two-device interoperability test, or audit.
No EAS CLI, external Mac/CI workflow, or automated publication is required or used.
The native Keychain owner's source is included as a candidate but is not used
by this probe. The device report does not exercise its Keychain behavior.

Production use is not enabled. In particular,
`pair` still requires an already-authenticated peer supplied by its caller, and
`read_after_native_grant` still requires authoritative native access checks.
Naming these methods does not establish an authenticated QR exchange or a
permission grant. Backup rollback on the same device is not detected by this
prototype; exclusion from ordinary backups is not a rollback defense.

## Remaining production gate

- Review the exact experimental full-MAC configuration; the historical audit
  does not automatically cover it or the new adapter.
- Authenticate the QR handshake, both identities, protocol version and context.
- Define bounded JSON metadata, skipped-key handling and replay/tombstone rules.
- Review the new native persistence and implement OS grants and restore handling;
  validate actual power-loss behavior, not just injected write errors.
- Integrate the versioned format, archive policy, UI and legacy compatibility.
- Build and verify on physical devices; retain the existing native privacy gate.

No key migration, packet-format switch, app dependency installation or publication
is performed by these probes.