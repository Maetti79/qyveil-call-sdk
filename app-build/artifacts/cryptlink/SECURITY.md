# Qyveil security baseline

## Development and release boundary

Build and iterate in Replit. Web preview is a working test environment, not a
secure messaging deployment. Use synthetic messages and PINs only.
Browser keys and vault data use separate test namespaces. Native iOS/Android
operations require SecureStore availability and never fall back to browser
storage, including on read, write or deletion errors.

The current native vault key is device-only and accessible while the device is
unlocked. App PINs and connection PINs are software access controls; neither
provides independent PIN-derived encryption of a connection. Connection PIN
attempts are persisted before verification, with a cooldown after repeated
failures. Leaving a connection or making the app inactive revokes its temporary
grant. Backgrounding locks the app. These controls do not defeat a compromised
runtime or offline manipulation of an extracted vault.

Messages use X25519, HKDF-SHA256 and XChaCha20-Poly1305. Newly received messages
retain their transport ciphertext inside the encrypted vault. Existing local
records remain readable. This protocol does not offer forward secrecy.
Shared links contain ciphertext; Qyveil does not upload message bodies to a
message server. Messenger providers may retain links and associated metadata.

## Sensitive diagnostics

Do not log PINs, keys, plaintext, complete shared links, imported QR payloads,
vault contents or raw exceptions containing those values. The app's crash
fallback intentionally withholds raw exception details. Framework development
tools may still produce diagnostics: never use real secrets or sensitive
messages in preview. Do not add remote crash reporting without reviewing its
payload collection and redaction.

## Verified here

Run from the workspace root:

    pnpm --filter @workspace/cryptlink typecheck
    node artifacts/cryptlink/scripts/test-key-storage.mjs
    node artifacts/cryptlink/scripts/test-transport-storage.mjs
    node artifacts/cryptlink/scripts/test-privacy-guard.mjs

The storage test uses platform adapters, not real Keychain hardware. Provider
tests cover retained ciphertext, compatibility, tampering, duplicate handling,
PIN changes/removal, cooldowns, interruption, and visibility-time boundaries.
Browser testing verifies navigation, direct-entry PIN gates and preview usability.

## Native privacy stage (implemented, not device-verified)

The current PIN-based reader uses the iOS `CryptLinkPrivacy` display module in
the existing cryptlink-guard package. It deliberately does not call the older
`GuardCrypto` biometric sealing/authentication API: that API uses a different
key/record policy. No keys, PINs, records, links or transport formats are migrated.

On iPhone, message plaintext is rendered only in a native label, not a React Text
element. A one-use display token is bound to an attached native view, expires
after ten seconds while preparing a read, and is revoked by interruption.
The native display starts its own configured 1–30 second deadline before
assigning plaintext, using a continuous monotonic clock and a main-run-loop timer
in common modes. Native layout and lifecycle checks also enforce expiry.
JavaScript's timer is only a countdown/extra revocation path on iPhone.
This is independent of the JavaScript thread, not a real-time guarantee against
an OS/UI-thread stall or a compromised process.

Application/scene deactivation clears native plaintext and adds opaque window
covers for app-switcher snapshots. Activation removes covers, never restores a
message. Detected recording/mirroring revokes pending and visible reads and
covers the app while capture is active. Stop recording/mirroring to use the app.
These are reactive OS signals; capture-transition timing needs physical testing.
**This does not promise screenshot prevention**, removal of already captured
frames, protection from an external camera, or guaranteed erasure of string copies
from memory. Plaintext and existing vault keys still pass through JavaScript.

Web remains an explicitly weaker, synthetic-data-only test mode, with its
existing JavaScript deadline. Missing or failing native privacy support never
selects that mode. Expo Go and older installed builds cannot open messages.
This privacy implementation targets iPhone; Android reading is also blocked
until equivalent current-reader native support is implemented. The legacy Android
guard's presence alone is not treated as sufficient protection.

The privacy adapter tests check fail-closed behavior and revocation; Swift source
tripwires check wiring, not UIKit execution or compilation.

## Release gate: new TestFlight build and physical iPhone

No native security guarantee should be inferred from browser tests. The next
stage requires a Replit-built TestFlight release and physical-iPhone verification:

- Validate the implemented native cover, deadlines and capture handling using
  [TESTFLIGHT-PRIVACY-CHECKLIST.md](TESTFLIGHT-PRIVACY-CHECKLIST.md).
- Separately design/review a deliberate Face ID/device-passcode key-access policy
  and compatible migration; that work is not part of this privacy stage.
- Separately reduce exposure of key material to JavaScript.

Before release, verify background/foreground transitions, screen lock,
authentication cancellation, changed biometric enrollment, deep links, cooldowns
after termination, reinstall and backup/restore behavior, and missing/corrupt keys.
Use disposable test data for reinstall/restore tests. Do not publish automatically.
Already-installed TestFlight copies do not receive workspace edits by themselves.

An independent protocol and native-key-handling review remains necessary before
strong security claims. Dependency scans are not a substitute for that review.