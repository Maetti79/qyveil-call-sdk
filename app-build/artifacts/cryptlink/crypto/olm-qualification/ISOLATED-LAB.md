# Isolated iPhone ratchet test integration

**Updated scope:** The user subsequently approved activating experimental
encryption in the normal app. See EXPERIMENTAL-MESSAGING.md. This laboratory
remains separate; the historical production gate below is not an audit result.

## Agreed scope

The user approved a complete **test-data-only integration**, not activation of
experimental cryptography for real conversations. They confirmed there are no
historical messages to migrate and will pair a new connection. The normal
application vault, app PIN and contact keys are not migrated or deleted.

The earlier user-reported iPhone success covered the synthetic native probe.
It does **not** verify the new interactive flow. Build a new TestFlight version
through Replit; no external Mac or EAS workflow is required by this design.
No publication is performed automatically.

## Implemented flow

Settings → isolated test lab → explicit test-data acknowledgement.

1. A creates a fresh offer with independently generated account keys, a one-time
   key, a random 128-bit connection ID and an Ed25519-signed bundle.
2. B imports the offer by QR or direct link/JSON and creates a signed answer
   bound to the offer's SHA-256 fingerprint. A imports that answer.
3. Both devices display the same 96-bit, six-group safety code derived from
   the SHA-256 transcript of both bundles. Compare it in person/over a separately
   authenticated channel and enter the other device's code on each device.
   Self-signatures alone do not authenticate a person. Existing identities
   cannot silently be replaced; remove the test connection and pair afresh.
4. A sends first. B imports bounded ciphertext without creating a session,
   consuming a prekey, decrypting a message or displaying content metadata.
5. Explicit Read opens a native consent alert. Only an active, uncaptured app
   may decrypt; the existing protected native reader displays the result for
   15 seconds. App lock/navigation/background cancels grants and hides content.
   The normal app PIN still gates the route. This is not an independently
   reviewed native app-PIN verification implementation.
6. B can reply after first authenticated read. Outgoing state, exact share
   packet, archive, incoming state and replay records commit transactionally
   before outputs are released. Resend uses the persisted packet.
7. Rereading uses a separately keyed encrypted archive, never retained spent
   message keys. Deleting a pending packet also marks it rejected locally.
   Deleting a read message retains replay/ID evidence. Retired connection IDs
   cannot be rejoined unless the user explicitly erases the entire test store.

The ratchet and 3DH session establishment remain vodozemac's implementation.
The signed-bundle transport and safety-code adapter are new integration code,
not a separately audited protocol. Full-MAC configuration remains experimental.

## Wire and storage boundary

Only the test importer accepts the `qyveil-isolated-test-olm2` domain. Links use
`cryptlink://ratchet-lab?test=...`; opening a link fills input, not the database.
The production message importer is unchanged and cannot use the lab state.
No key server, HTTPS landing-page request or trusted online clock is required.

The protected JSON contains version, type, random message ID, connection ID,
transcript binding, sender and recipient identities, text, creation time and
optional reply reference. The creation time is an unverified sender statement,
not ratchet order. The outer envelope exposes only the test protocol/version,
connection ID, Olm packet type and encoded ciphertext. Olm headers, session
linkability, ciphertext length, key bundles and messenger metadata still leak.

Strict typed deserialization rejects unknown/duplicate fields and wrong types.
No content is interpreted as HTML, executed or automatically fetched.

- Text: at most 700 Unicode scalars and 2048 UTF-8 bytes; UI may be stricter.
- Entire request/wire input: 24576 UTF-8 bytes; URL input: 32768 JS characters.
- QR display: at most 1800 link characters; larger packets use full copy/share.
- 8 active connections, 128 pending packets/outbox packets/archives per connection.
- 4096 consumed receipt/message identifiers per connection; 1024 retired IDs.
- Entire encrypted test state: 8 MiB. Capacity failures do not evict replay evidence.
- Upstream Olm: 40 skipped keys per receiving chain, 5 receiving chains,
  maximum accepted message gap 2000. Older skipped keys can become unreadable.
  There is no wall-clock expiry promise or online time dependence.

The native owner uses a different device-only Keychain item and backup-excluded
Application Support directory. Lock/background drops the Rust-owned vault/key.
Missing key/database combinations fail closed and require explicit test-store
reset. The reset action remains reachable even if initialization fails.
Global “erase all data” also erases the test store, before removing the app PIN.
Independent test-store reset does not change the normal app PIN or normal vault.

Same-device snapshot rollback is **not** generally detected. Explicit full test
erasure also removes replay evidence, so pair afresh afterward. SQLite commit
tests do not prove physical power-loss durability or flash erasure. Swift/JS
plaintext copies cannot be claimed to be completely zeroized.

## Browser and other platforms

The ordinary, separately stored browser test preview remains usable. An explicit
browser-to-iPhone lab now uses the same Rust dispatcher through WebAssembly;
see BROWSER-LAB.md for pairing and its memory-only lifetime. It accepts only
the isolated test domain. Expo Go/Android still show an unavailable notice,
and native production messaging never falls back to browser cryptography.

## Automated evidence

- 16 Rust tests: existing vault regressions plus signed pairing/code checks,
  Unicode JSON/metadata, downgrade/tamper failures, duplicate/unknown fields,
  context substitution, reorder/skipped-key eviction, archive reads, deletion,
  reimport, exact resend after reopening and failed receive/send commits.
- Generated foreign-language ABI check also drives the complete lab pairing,
  import/read and resend flow using synthetic local participants.
- Link tests cover native intent routing, malformed/oversized URLs, duplicate
  field preservation and disabled native operations in browser mode.
- Existing transport storage, key-storage and privacy adapter regressions.
- TypeScript check; iPhone/simulator Rust archives and matched Swift bindings.

## Two-iPhone acceptance checklist (still requires a new build)

Use invented text only and airplane mode where appropriate.

- [ ] Both devices enter the lab; normal app PIN still gates access.
- [ ] A offer → B scan → B answer → A scan works offline.
- [ ] Codes match; an incorrect code fails; both confirm the correct code.
- [ ] A sends Unicode text with creation time/reply reference; B import shows
      ciphertext only and no plaintext before Read.
- [ ] Native consent/15-second reader work; background, locking, navigation,
      cancellation and recording/mirroring cannot reopen a stale result.
- [ ] B replies; A reads. Out-of-order packets within retained limits work.
- [ ] Refresh/reopen and resend preserve exactly the original outgoing packet.
- [ ] Archive reread works; delete/reimport never restores deleted contents.
- [ ] Removing a connection requires fresh pairing; mismatched identities fail.
- [ ] Explicit test-store erase leaves normal app PIN/store intact.
- [ ] Global erase removes the lab too; restart does not restore test history.
- [ ] Capture native build/runtime failures without posting keys or plaintext.

Production remains gated on exact-configuration/integration review, native
access-policy review, restore protections and device evidence. Passing this
checklist is engineering evidence, not an independent security audit.