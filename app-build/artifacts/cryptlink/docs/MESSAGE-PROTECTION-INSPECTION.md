# Authenticated protection preview

The production MLS core accepts `{"operation":"Inspect","id":"…","receipt":"…"}`.
Both the browser worker and iOS JSON adapter use this same operation. The legacy
isolated Olm laboratory does not implement per-message protection or this preview.

Successful output has exactly four fields:

```json
{"protection_version":1,"one_time":true,"password_protected":true,"tap_required":true}
```

These are independent flags, not an enum. Normal text has both flags false.
Control messages require a tap even without either protection option.
No text, sender metadata, password envelope, keys or decrypted attachments cross
the inspection boundary. A password is neither accepted nor required for inspection.

## Security boundary

- Pending messages are processed/authenticated by upstream OpenMLS using a
  disposable provider loaded from current storage. Member identity, message
  binding and supported options are checked before returning flags.
- Inspection never saves that provider, merges a commit, reveals password text,
  archives a message, or updates ratchet state, replay/once receipts or message IDs.
- Existing archives are authenticated using their local archive AEAD before
  extracting policy. Consumed/deleted one-time packets cannot be inspected.
- Browser inspection is serialized under the existing Web Lock but does not
  write a snapshot. Native inspection leaves the encrypted SQL row and its
  checkpoint unchanged. Native freshness verification still runs before release.
- Unsupported/malformed options, corrupt ciphertext and absent messages fail
  closed. No flags are accepted from outer links or packet wrappers.
- The native adapter advertises `messageProtectionInspectionVersion() === 1`.
  Older native builds cannot silently fall back to `Read`.
- Both readers bind asynchronous results to the exact connection/receipt/mode.
  Opening is blocked until verification succeeds. Failure leaves the card closed
  with an explicit error. Confirmed badges survive hiding/cancelling a prompt.
  At display time 0, only confirmed ordinary messages may automatically open;
  protected messages still need an explicit tap, with the existing core automatic
  read guard retained as defense in depth.

## Reproduction

From `artifacts/cryptlink/crypto/olm-qualification`:

```sh
export GLIBC_TUNABLES=glibc.rtld.optional_static_tls=1048576
cargo +1.99.1 test --locked --features native --lib
cargo +1.99.1 build --locked --features native --example pq-interop
bash tools/build-web-lab.sh
bash tools/build-replit-ios.sh
```

From the workspace root:

```sh
pnpm --filter @workspace/cryptlink typecheck
pnpm --filter @workspace/cryptlink test:protection-inspection
node artifacts/cryptlink/scripts/test-reader-view-children.mjs
node artifacts/cryptlink/scripts/test-message-options.mjs
node artifacts/cryptlink/scripts/test-browser-ratchet.mjs
```

The tests cover all four combinations, exact output allowlisting, pending and
archived records, repeated queries, cancelled prompts, incorrect passwords,
native SQLite reopen, browser snapshot restore, both native/WASM directions,
tampering, unsupported policy, stale UI results and no-write worker behavior.
The UI tests render the actual readers/hook with mocked platform and crypto
boundaries; the interoperability tests use the actual compiled cores.

The packaged arm64 device/simulator archives are cross-compiled and their Mach-O
platforms checked. This is not evidence of Apple SDK/Swift compilation, final app
linking or a signed TestFlight device run. Device acceptance must confirm badges
before tapping, cancellation and relaunch without consuming a view opportunity.
