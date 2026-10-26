# Required review before Qyveil integration

This checklist describes missing evidence, not completed security work.

The user subsequently authorized an isolated test-data integration. Its
implemented flow and remaining boundaries are in ISOLATED-LAB.md. That
authorization is not a production security sign-off; this review gate remains.

## Protocol review

- Confirm exact vodozemac 0.11.1 full-MAC semantics and the implications of
  enabling experimental-session-config, including session restoration.
- Review offline authenticated identity/one-time-key bundle exchange:
  canonical signed fields, session and protocol binding, human verification,
  role selection, replayed bundles, key substitution, and identity changes.
- Define skipped-key limits and replay handling without editing serialized
  library internals or retaining consumed keys for message rereading.
- Ensure no outer metadata is trusted unless authenticated by the protocol
  or checked against matching protected fields.

## Key ownership and persistence review

- Replace prototype secret-pickle strings at the JS boundary with native
  ownership and an encrypted transactional commit boundary before production.
- Commit session advancement, consumed prekeys, replay state, message archive
  and outbound packet as one operation. Exercise failure at every write point.
- Define what app lock/unmount, backgrounding, crashes and retry mean for an
  operation in flight; no stale result may reopen access.
- Treat snapshots/backups/restore and cloned vault states explicitly. A
  previously valid snapshot can reintroduce deleted keys and reused states.
- Separate retained ciphertext, consumed transport keys and locally readable
  archives in security claims. Document unavoidable memory/flash limitations.

## Build and runtime review

- Generate native and web glue from the same pinned sources, not a mixture
  of third-party v1 binaries and v2 glue.
- Compile Apple/Android targets and exercise identical vectors through actual
  Swift/Kotlin and generated browser JS entry points.
- Bundle all runtime assets for offline operation; never proxy cryptography
  to a server when native or WASM support is missing.
- Verify native reader privacy is preserved on a physical iPhone.

## Evidence currently available

See README.md for reproducible commands. On 2026-10-04 the user reported
"IPhone test passed" after the Replit-only native diagnostic was prepared.
Treat this as user-reported diagnostic runtime evidence, not a complete
device-security approval. The synthetic diagnostic does not exercise the
production Keychain owner, PIN/lifecycle grants, authenticated QR pairing,
backup restoration, or real message integration.

No independent cryptographic audit or production transport migration has
occurred. Qualification of the full-MAC bindings is not authorization to
silently enable the experimental configuration for real conversations.