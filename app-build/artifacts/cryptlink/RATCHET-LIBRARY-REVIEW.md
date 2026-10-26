# Ratchet integration: decision gate

Initial review 2026-10-03; native-store qualification continued 2026-10-04.
This includes isolated prototypes and tests, not a security audit or completed
mobile integration. The application still uses the legacy protocol.

The user has now additionally authorized experimental activation in the normal
iPhone messaging flow. See crypto/olm-qualification/EXPERIMENTAL-MESSAGING.md.
Independent security review and a new two-device verification remain pending.
The normal native home no longer creates old-protocol connections.

Previously, the user authorized the full **isolated iPhone test flow**, said
there are no old messages, and chose fresh pairing. That flow is now implemented
in a separate native store and UI; normal conversations still use the legacy
protocol. See crypto/olm-qualification/ISOLATED-LAB.md for exact scope, limits,
automated evidence and the new two-device TestFlight checklist. The earlier
successful user-reported native probe does not verify the new UI flow.

## Findings

### Signal libsignal

- Upstream Node package currently identifies itself as 0.104.0 and
  `AGPL-3.0-only`. This is not a dependency we should silently incorporate while
  the workspace package declares MIT. MIT code can be combined with AGPL code,
  but distribution of the combined work introduces additional obligations;
  product-owner approval and appropriate licensing review are required.
- The upstream implementation is used by Signal and includes Double Ratchet.
  Its README explicitly says use outside Signal is unsupported.
- Swift and Java APIs exist. The TypeScript distribution ships Node native
  addons, not a drop-in browser/Hermes implementation. Native Expo integration
  and a compatible browser testing strategy remain unverified.
- No independent audit of the exact proposed release and Qyveil integration
  was established by this review. Protocol review is not integration review.

### vodozemac / Olm alternative

- The initially inspected upstream source identifies itself as 0.11.1,
  Apache-2.0, with Rust 1.96. The published 0.11.1 crate used below declares
  Rust 1.89 and builds with that toolchain; do not conflate main with a release.
  It implements Olm (a Double Ratchet protocol) and Megolm; only Olm is relevant
  for this one-to-one messaging requirement.
- Least Authority's 2022 audit is available. Its coverage is specific to the
  revisions cited in the report, not an automatic approval of the latest
  release, a new handshake adapter, or third-party bindings.
- This is not Signal wire compatibility or an interchangeable Signal X3DH/PQXDH
  implementation. Its own authenticated setup and identity-verification
  requirements must be evaluated before selecting it.
- A third-party `@dtelecom/vodozemac-wasm` wrapper advertises React Native
  support in its README. However, the fetched package manifest (0.3.0) lists
  only Node/browser exports and build targets. Do not treat the README claim
  as proof of native support; inspect a pinned release and actual build output.
- No native runtime compatibility or offline browser packaging was tested.

## Apache path selected; qualification result

The user selected further evaluation of Apache-licensed Olm. AGPL/libsignal is
not approved by that selection. No application dependency was installed.

The following npm release archives were downloaded to a temporary directory,
and their bytes matched the registry's SHA-512 integrity values:

- `@kinsh/vodozemac-wasm` 0.4.2
- `@kinsh/vodozemac-rn` 0.2.2

The native archive includes an iOS device/simulator XCFramework, Swift/Obj-C++
bridge, CocoaPods specification, and Android native libraries. Presence is not
native compilation or runtime verification. The official
`matrix-org/vodozemac-bindings` repository explicitly labels itself unmaintained;
these packages are third-party bindings, not that official project's releases.

The Node WASM package passed the isolated synthetic-data probe in
`scripts/probe-olm-library.mjs`: Unicode JSON/metadata roundtrip, peer-identity
extraction, bidirectional exchange, out-of-order delivery, session serialization
and reload, duplicate rejection, and failed-authentication state preservation.
This probe is not an authenticated QR handshake or a Qyveil integration test.
It uses no app data and prints no key material or plaintext.

### Security gate remains open

Both inspected binding source paths hardcode `SessionConfig::version_1()`.
Upstream's Olm configuration defines that as AES-256 with an HMAC tag truncated
to 8 bytes. Least Authority's 2022 audit **Issue J** describes the shortened
tag and lists it as **Unresolved**. The report acknowledges the Matrix team's
low-risk assessment but recommends at least a 16-byte tag.

This is a 64-bit authentication-tag limit, not a break of AES-256 or a claim
that messages can readily be decrypted. Nevertheless, it is not a limitation
to silently introduce in a new Qyveil protocol replacing 128-bit AEAD tags.

Upstream offers an untruncated-MAC Olm version 2, but the currently inspected
source gates it behind `experimental-session-config`. The published bindings
do not expose that choice. Enabling it would require new matched native/WASM
builds, interoperability and negative tests, and a review of the exact
configuration and integration. The 2022 audit does not automatically certify
that configuration or our handshake/storage layer.

Consequently, the Apache path is technically plausible but has **not passed
the production integration gate**. Do not mark the full task complete.

## Full-MAC qualification authorized and built

The user authorized qualification of adjusted bindings and their security.
The isolated `crypto/olm-qualification` crate now uses exactly vodozemac 0.11.1,
disables default features and selects only Olm version 2. Cargo.lock pins the
resolved dependency graph. It exports one shared request processor through
UniFFI for native callers and wasm-bindgen for web callers.

Verified in this Linux workspace using Rust 1.89.0:

- Five native-feature Rust tests pass: full-MAC JSON session setup, reply,
  out-of-order reception and reload, duplicate rejection, tampering rejection
  without state mutation, incorrect peer rejection without consuming the
  one-time key, v1 downgrade rejection, and malformed bridge request checks.
- Native-feature release compilation succeeds (Linux, not Apple/Android).
- The wasm32-unknown-unknown release build succeeds.
- No Qyveil app code, transport format, stored keys or messages changed.

An initial bridge test caught that a serde unit enum variant accepted an extra
field despite the enum-level deny-unknown-fields annotation. The empty struct
variant now rejects it; the regression test remains. Do not equate a type
annotation with tested input rejection.

### Not established by these checks

There is no independent review of the exact full-MAC setup/adapter, no
generated Swift/Kotlin/Web-JS runtime interoperability evidence, no physical
iPhone test, and no claim of erasing all language-runtime string copies.
The prototype transports unencrypted key pickles across its language boundary:
it must **not** be used as Qyveil's production persistence API as-is.

The next qualification gate is review of a native secret-owning, transactional
storage interface and an authenticated offline handshake, followed by matched
Apple/Android/WASM bindings and cross-target tests. The prototype neither
implements nor verifies those properties. It is unsafe to call the assigned
Forward Secrecy integration complete on the basis of these results.

## Integration constraints

### Native-store qualification update

The native build no longer exports the raw `process` pickle API. An opaque
UniFFI `NativeVault` now keeps account/session pickles in Rust and commits them
with encrypted archives, replay tombstones and outbox packets in an encrypted
SQLite record. Import does not decrypt. Read output and send output are only
released after commit; repeated sends return the same stored packet.

Eleven Rust tests plus an actual generated Python-to-native ABI probe pass.
The latter checks native object calls and confirms the raw pickle API is not
exported. It is not a test of Swift, iOS, Android or authoritative PIN grants.
Native Linux and WASM release builds pass.

Generated Swift bindings, a separate device-only Keychain owner candidate, and
a macOS/Xcode build script are present. The Apple build attempt is blocked:
this Linux workspace has no Apple SDK/xcrun (script exit 2).
At that stage there was no Apple binary, Swift typecheck or physical-device
proof. The later Replit-only cross-compilation result is documented below.

### Replit-only route supersedes the local SDK blocker

The user explicitly rejected an external build workflow. Investigation then
showed that compiling a static Rust library does not require linking an Apple
application in Linux. With Apple targets using system sqlite3, both
`aarch64-apple-ios` and `aarch64-apple-ios-sim` static libraries now build here.
Mach-O CPU/platform checks pass and the binaries, generated Swift and headers
are packaged as a local XCFramework. Source/binary hashes and license notices
are retained. Expo's Apple autolinker detects the local diagnostic module.

The app now has a synthetic-only native test in Settings; actual message
encryption is untouched. Final Swift/CocoaPods linking and the physical iPhone
test still require Replit's managed native build. The old local `xcrun` failure
is NOT evidence that a separate Mac or external build service is required.

The direct official documentation confirms managed TestFlight builds without a
local Mac and says EAS CLI/Build are not supported on Replit. It does not state
the blanket prohibition of bundled XCFrameworks asserted by an earlier search
summary. Do not repeat that unsupported claim. This particular integration is
was not proven by the local build alone.

### User-reported iPhone diagnostic result

On 2026-10-04 the user reported "IPhone test passed" following the instructions
to build through Replit and run the Settings native diagnostic. This confirms
the route at the level of the user's report; no build log or independent
device instrumentation was supplied. Earlier statements above describing
the missing iPhone diagnostic evidence are historical.

The report does not approve the experimental full-MAC configuration for real
messages and does not test the production Keychain owner, native access grants,
two-device QR authentication, restore handling or complete message integration.

The native owner remains outside Expo auto-registration. QR authentication,
native PIN/lifecycle enforcement, recognized backup/rollback handling, bounded
protected JSON metadata and the user-facing integration remain unfinished.
The historical audit still does not certify the experimental configuration
or this persistence adapter. The full task remains incomplete.

Do not change the project license, migrate existing records, or write a custom
ratchet to bypass the security gate.

Both paths retain the requirements for offline setup, encrypted versioned JSON
payloads and metadata, atomic session persistence, bounded skipped keys, and
no plaintext processing at mere link import. There must be no server-side
crypto proxy as a workaround for missing client support.

The approved task's remaining implementation and verification are not complete.
Existing messages, keys, dependencies, and app behavior have not been changed.

## Sources

- https://signal.org/docs/specifications/doubleratchet/
- https://github.com/signalapp/libsignal/blob/main/LICENSE
- https://github.com/signalapp/libsignal/blob/main/README.md
- https://github.com/signalapp/libsignal/blob/main/node/package.json
- https://github.com/matrix-org/vodozemac/blob/main/README.md
- https://github.com/matrix-org/vodozemac/blob/main/Cargo.toml
- https://matrix.org/media/Least%20Authority%20-%20Matrix%20vodozemac%20Final%20Audit%20Report.pdf
- https://github.com/dTelecom/vodozemac-wasm/blob/main/README.md
- https://github.com/dTelecom/vodozemac-wasm/blob/main/package.json
- https://github.com/matrix-org/vodozemac-bindings/blob/main/README.md
- https://github.com/Meneleus/vodozemac-bindings/blob/main/src/lib.rs
- https://github.com/Meneleus/vodozemac-bindings/blob/main/crates/vodozemac-ffi/src/lib.rs
- https://github.com/matrix-org/vodozemac/blob/main/src/olm/session_config.rs
- https://registry.npmjs.org/@kinsh%2Fvodozemac-wasm/0.4.2
- https://registry.npmjs.org/@kinsh%2Fvodozemac-rn/0.2.2