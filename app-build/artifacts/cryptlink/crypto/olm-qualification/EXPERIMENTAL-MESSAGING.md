# Normal messaging flow: experimental activation

The user explicitly chose activation for real messages after disclosure that
the full-MAC configuration is experimental, independent review is outstanding,
and the new flow still needs two-iPhone verification. This is permission to
enable the feature, not evidence of security approval.

## Integration

- Native home, new connection, scan and import enter the ratchet flow.
- Opening `cryptlink://ratchet?packet=...` only fills input. Pairing/import and
  reading require explicit actions. No server lookup or automatic decryption.
- Fresh offer/answer exchange, safety-code comparison, local contact names,
  encrypted JSON metadata, exact resend, archive reread, message deletion and
  connection retirement use the existing transactional Rust engine.
- Real messages use `qyveil-messages-olm2`. Lab messages retain
  `qyveil-isolated-test-olm2`. The domain is signed into pairing bundles and
  bound into the transcript and encrypted payload. Native adapters reject
  the other domain; Rust also rejects cross-domain answers/envelopes/payloads.
- Real conversations use their own Keychain service and private, backup-excluded
  directory. Lab data and old-format app data are not copied, converted or erased.
- App PIN gates the routes as before. The configured 1–30 second read duration
  applies to real messages. App lock, navigation and background revoke readers.
- Deleting the real-message store preserves the app PIN, old-format data and
  laboratory. Global erase removes both ratchet stores before removing the PIN.

## Limits and verification

The underlying capacity/retention, snapshot rollback and native-consent
limitations from ISOLATED-LAB.md still apply. Experiment warnings remain visible.
Existing optional old-contact PINs are not transferred to fresh ratchet peers.
Legacy link settings and statistics remain explicitly labelled as old-format
settings, not settings/counts for the new protocol.

The browser retains its separate old-format test preview and also offers an
explicit, test-domain-only WASM lab (BROWSER-LAB.md). Android and Expo Go
have no native ratchet implementation and fail explicitly. Old iPhone binaries
must be rebuilt; the new route does not silently use the previous protocol.

17 Rust tests cover the shared engine plus real-domain pairing, rename,
bidirectional JSON messages and cross-domain rejection. Link tests cover
production intent routing, namespace separation and no browser fallback.
Existing storage/key/privacy regressions and TypeScript checks pass.
Rust iPhone/simulator archives and matching Swift bindings are regenerated.

The workspace cannot compile the final UIKit/CocoaPods app. A new Replit
TestFlight build and physical two-device pass remain required. Apply the device
checklist in ISOLATED-LAB.md to the normal home flow, additionally verifying
real/lab store isolation and global deletion. No publication was performed.