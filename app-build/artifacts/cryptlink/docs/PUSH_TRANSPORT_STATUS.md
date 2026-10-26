# Optional push transport: implementation status

This is an engineering status document, not a claim that push delivery works in
the app. The existing offline message encryption and transfer options remain
usable without the optional infrastructure.

## Implemented

### Ciphertext-only incoming queue

- A native SQLite inbox is independent of the PIN-protected message store.
  It stores received encrypted packet bytes, an exact-byte SHA-256 queue ID,
  the outer connection ID and first local receive time. It has no read,
  decryption or PIN/key access.
- SQLite uses transactions, `synchronous=FULL`, `fullfsync=ON` and a rollback
  journal. The directory is excluded from device backups. File protection is
  `completeUntilFirstUserAuthentication`: the queue can be written after the
  first device unlock, including after the device is locked again.
- The browser development peer has an IndexedDB implementation.
- Limits: 24,576 bytes per packet, 128 queued packets per connection and
  512 total. Full/unavailable storage rejects receipt rather than dropping data.
- Normal production Import operations pass through this queue on clients
  with the new module. Older installed native builds retain foreground Import;
  they do not acquire background queue capability through a JavaScript update.
- After app PIN unlock, the foreground bridge imports queued packets for
  confirmed contacts. It never calls Read. Unknown contacts and failed imports
  remain queued; the UI reports deferred packets and allows retry.
- Removal follows successful protected-store Import. A crash between Import and
  queue removal is recoverable through the existing engine's duplicate handling.
- Retiring a contact clears its queued entries; an explicit full app reset also
  clears this inbox. The first receive timestamp is retained on delayed import.

Outer-envelope checks are not cryptographic authentication. The original packet
bytes are preserved for the engine's strict parser. Both remote transport
implementations must authenticate and authorise their session before writing
through the guarded inbox entry point.

### Optional server

The existing API server now contains a disabled-by-default transport module at
`/api/transport/v1`, plus PostgreSQL migrations:

- Device registration, subscription replacement and revocation.
- Ed25519 ownership proofs binding method, full path, timestamp, nonce and exact
  request-body digest. Server-derived device addresses are not bearer tokens.
- Persistent nonce replay rejection and a 60-second clock-skew window.
- Bilateral per-contact permission and revocation.
- Two-minute sessions, opposite-direction attempt coalescing and device quotas.
- Ready/complete/cancel and pending-session operations.
- Challenged, signed WebSocket authentication; participant-scoped opaque
  signaling forwarding with size, queue and connection-duration limits.
- Optional short-lived coturn REST credentials.
- APNs background adapter: push type `background`, priority `5`,
  `content-available: 1`, per-contact collapse ID and session-matched expiration.
- Web Push/VAPID adapter with a restricted push-provider endpoint allowlist.
- AES-256-GCM encryption of push subscriptions at rest using a separate server
  storage key. Tokens, subscriptions, packet contents and signaling are not logged.
- At most three wake-up attempts per session with backoff, waking both endpoints
  if they have subscriptions. Token invalidation is conditional on the current
  subscription, so a late response cannot remove a newly rotated token.
- Expired/non-pending sessions and expired nonces are deleted periodically.

The server does **not** accept or persist message packets. `complete` closes a
signaling session; it is not a cryptographic per-message delivery acknowledgement.
APNs/Web Push acceptance is not evidence of delivery.

The server currently supports **one process/instance**. A PostgreSQL advisory
lease rejects a second process. Scaling requires shared signaling pub/sub and
distributed operational rate limiting, not merely more server instances.

### Cryptographic scope

Message encryption remains the existing MLS post-quantum suite. Server
registration uses classical Ed25519 over HTTPS/WSS; it is not a new post-quantum
contact-authentication protocol or a replacement for the existing QR-verified
contact identity.

### Foreground device transport

- A shared `@workspace/transport-protocol` contract defines exact signed routes,
  domain separation, timestamps, canonical base64url, HTTP proof headers and
  validated session responses. Server and client use the same proof text.
- The client implements signed registration, subscription replacement,
  permissions, session creation/pending/actions and challenged WebSocket
  authentication. It requires an explicit HTTPS origin, rejects redirects,
  omits ambient cookies, bounds responses, verifies the expected peer and
  rejects late responses after it is stopped. It does not retry automatically.
  Its fetch adapter must support streaming response bodies and redirect
  rejection; a native adapter still needs device qualification (React Native's
  legacy fetch does not supply `body.getReader()`).
- Browser development credentials use non-extractable WebCrypto Ed25519 keys
  in IndexedDB. Concurrent creation preserves the first identity; a persistent
  generation rejects creation that overlaps credential erasure. Signing an
  erased/replaced identity fails rather than creating another key.
- A separate native credentials module uses CryptoKit Ed25519 and a
  non-synchronizable `AfterFirstUnlockThisDeviceOnly` Keychain item. Only its
  public identity and restricted transport-request proofs cross the JS bridge.
  It never opens the PIN or message store. This is Keychain device binding,
  **not** a Secure Enclave Ed25519 key or PQ contact authentication.
- Native credential source has not been Apple-compiled or device-tested.
  The browser credential storage is not an iOS hardware/device isolation claim.
- Confirmed contacts can opt into an explicit HTTPS transport origin, after
  metadata disclosure, in contact settings. Both contacts must exchange the
  separately encrypted routing document. Send is unavailable until this is done.
- RFC 9420 `export_secret`, provided by the existing OpenMLS PQ suite, derives a
  separate application key bound to the QR-verified transcript. It is not an MLS
  message key. Routing revisions and device addresses/public keys are protected
  by the existing noble XChaCha20-Poly1305 implementation. Both peers must first
  derive this key in the same MLS epoch; mismatches fail closed.
- Signaling authenticates the session ID, two fresh challenges, both routing
  addresses and DTLS SHA-256 fingerprints. Trickle ICE is encrypted under the
  same session context. Browser RTC and react-native-webrtc foreground adapters
  use ordered, reliable data channels, without media tracks or permissions.
- The native signing identity and routing state use separate device-only
  Keychain items; browser routing state is encrypted using a non-extractable
  WebCrypto key. Neither opens message/PIN keys.
- Outgoing delivery state is persisted inside the existing encrypted MLS
  snapshot, with the original outbox ciphertext retained for retries.
  Acknowledgements name the exact ciphertext hash and both session challenges,
  and are sent only after the authenticated recipient's queue transaction commits.
  Server completion or push-provider acceptance is never delivery confirmation.
- Queue authorization tokens are checked inside the same transaction as receipt.
  Revocation removes authorization but preserves already-received ciphertext.
  Contact retirement/reset deletes queued entries and authorizations. Stopped
  sessions and old installation/contact callbacks cannot enqueue through the
  transport entry point. Manual Share/QR/Nearby imports stay independent.
- Foreground polling resumes pending sessions and retries unacknowledged
  ciphertext; local consent is enforced even when server revocation is offline.
  Re-enabling a previously routed contact first requires successful server
  revocation of its prior route. No automatic Read is performed.

### Native locked-device receive — source implementation, not device qualified

- The existing Expo module registers `QyveilTransportAppDelegate` as an
  app-delegate subscriber. APNs registration, native token changes and failures
  do not need a React bridge. Token bytes never cross that bridge.
- The user opts into installation-wide background receive from the existing
  contact transport settings. It applies only to enabled, routed contacts.
  Silent background pushes do not request alert/badge/sound permissions and
  produce no plaintext or local message notifications. App settings can be
  opened explicitly.
- APNs tokens and opt-out/retry state use a separate device-only,
  after-first-unlock Keychain item, alongside the separate transport identity
  and routing state. Neither message-key accessibility nor PIN policy changes.
- Subscription writes are serialized. Token changes retry the current token;
  late failures do not delete a newer token. Opt-out is saved locally first,
  cancels native work and unregisters from APNs; remembered origins remain
  pending until authenticated server subscription disablement succeeds.
- `remote-notification` and the production APNs entitlement are configured
  without changing `app.cryptlink.mobile`. `QyveilAPNsEnvironment` is explicit
  native build configuration (`production`, for TestFlight), never hostname
  inference. For a development-signing build, set the entitlement to
  `development` and this Info.plist value to `sandbox` together. Validate the
  actual signed entitlement and profile; the source file cannot prove them.
- The receiver uses native URLSession HTTPS/WSS and the same JitsiWebRTC
  dependency as the foreground adapter. It does not launch React, access
  message history/outbox/PIN keys, import into the vault, or call Read.
  The sender must have a running foreground sender; this is not a new
  background sender or a server-side message mailbox.
- Signaling uses the existing contact-bound exporter application key,
  XChaCha20-Poly1305 AAD, fresh challenges, routing addresses and authenticated
  DTLS fingerprints. Native control AEAD calls the existing RustCrypto
  implementation through a stateless UniFFI helper, not new Swift cryptography.
- Packets are checked against the exact byte hash, connection, session and
  challenges. The current consent token is checked inside the native SQLite
  transaction. Only after successful durable COMMIT and a fresh lifecycle check
  is the `stored` frame sent. A lost receipt is retried by the existing sender
  using the original ciphertext; inbox deduplication preserves first receive time.
- Pushes contain only a session hint. The receiver queries authenticated pending
  sessions and accepts at most two connections in one window. Signaling, ICE,
  packet counts and HTTP/WebSocket sizes are bounded. HTTP redirects are rejected.
  Pending queries run once per approved origin concurrently inside the same
  deadline. The authorized hinted session takes the first slot before fallback
  sessions; unapproved peers are filtered and duplicate sessions cannot consume
  both slots. The pure Swift selection policy has a host-executable test harness
  at `scripts/native/receive-selection/main.swift`.
  Its multi-contact/origin, unauthorized-peer and duplicate-slot cases pass
  with the Linux Swift interpreter; this tests selection only, not Apple APIs.
- A shared window is capped at 22 seconds or the OS remaining budget minus two
  seconds, whichever is shorter. Monotonic uptime prevents wall-clock changes
  extending a receive window. Coalesced pushes cannot extend it. Expiry,
  foreground transition, routing changes and reset close sockets/peers and
  drain OS callbacks once. Window IDs reject late callbacks from older runs.
- On next foreground launch, registration/opt-out synchronization resumes and
  the existing foreground sender/poller can retry pending ciphertext. Native
  background work is not guaranteed after suspension or force-quit.
- Full identity erasure disables locally first and attempts server device
  revocation for remembered origins within six seconds before deleting keys.
  Offline/failed remote revocation is **not confirmed**: local credential/token
  erasure and inbox barriers still deny receipt, but server metadata may remain
  until server expiry/administrative deletion. No network success is fabricated.
- iPhone and simulator Rust archives and UniFFI bindings have been rebuilt.
  The native source passes a Swift syntax parse in Linux; this is **not**
  Swift typechecking, Apple SDK compilation, linking or device execution.

## Not qualified / not ready for release

1. Apple/Swift/CocoaPods compilation and signed-device verification of the
   native foreground client and new credentials module. The rebuilt Rust
   iPhone/simulator archives are not evidence of Swift/device execution.
2. Cross-network STUN/TURN and provider configuration acceptance. Foreground
   clients work independently of a push subscription by polling while open.
3. Apple compilation and signed-device verification of the new native
   app-delegate/APNs/WebRTC receiver, including token lifecycle and budget paths.
5. Web Push Service Worker, subscription/settings UI and visible notification
   handling. Do not assume background WebRTC in a Service Worker.
6. Provider configuration, deployment activation and all signed-iPhone
   background/locked-device/force-quit/carrier-switch/TURN acceptance tests.

Any future background producer must use the guarded inbox entry point and
current consent token, never the unguarded manual-import API.

The native modules are source code awaiting Apple compilation and a new signed
build. Linux source checks do not establish SQLite durability or file protection
behavior on an actual iPhone.

### Locked-iPhone implementation prerequisite

The native receiver extends the authenticated foreground wire contract in
`lib/transport`, rather than defining an incompatible transport protocol.
Both implementations need signed-device interoperability evidence before
claiming that background activation works.
Do not treat a valid push payload, a server session ID, an outer connection ID
or successful WebRTC negotiation as verified contact authentication.

Background integration must use the same authenticated protocol without a
React/JavaScript runtime. Separate transport credentials must use device-bound
Keychain accessibility after first unlock; existing PIN and message keys must
remain unchanged. A bounded native execution window must cancel network work
and finish each OS callback once on expiry. A later push or foreground resume
must recover from durable state, never from an assumed previous receipt.

No new signed build or physical-device acceptance result is recorded here.
Do not enable background receive or claim it works based on this checklist.
See [the device acceptance record](PUSH_BACKGROUND_ACCEPTANCE.md).

## Configuration and deployment

No credentials are committed and the transport is off unless explicitly enabled.
Use the workspace Secrets mechanism for credential values. Do not place them in
app configuration, native JavaScript, source files, tickets or logs.

```text
# Non-secret operational configuration
QYVEIL_TRANSPORT_ENABLED=false
APNS_TOPIC=<existing-iOS-bundle-identifier>
TRANSPORT_WEB_ORIGINS=https://<approved-web-development-origin>
TRANSPORT_STUN_URLS=stun:<your-stun-host>:3478
TRANSPORT_TURN_URLS=turns:<your-turn-host>:5349

# Server-only secrets; values intentionally omitted
DATABASE_URL
TRANSPORT_STORAGE_KEY          # 32 random bytes, unpadded base64url
APNS_TEAM_ID
APNS_KEY_ID
APNS_PRIVATE_KEY              # APNs .p8 signing key
WEB_PUSH_SUBJECT              # mailto: or HTTPS operator contact
WEB_PUSH_PUBLIC_KEY
WEB_PUSH_PRIVATE_KEY
TRANSPORT_TURN_SECRET
```

APNs subscriptions explicitly distinguish sandbox from production. TestFlight
uses the production APNs environment. Never select an environment based on the
website hostname. Missing push-provider configuration does not simulate a send.

The API server can be deployed independently with its existing build/start
commands and a configured `PORT`; retain the `/api/transport/v1` path prefix.
The same prefix contains HTTP and the WebSocket upgrade path, so the proxy must
route both and support HTTPS/WSS upgrades. Apply the SQL migrations to the
**development** database before enabling:

```sh
pnpm --filter @workspace/api-server run transport:migrate
pnpm --filter @workspace/api-server run build
pnpm --filter @workspace/api-server run start
```

The migration command adds only the `qyveil_transport` schema and its tables.
It does not migrate message data or replace existing storage. It acts on the
database in the process environment. For Replit-managed production databases,
enable the production database in Publishing and review/accept its schema diff.
Do not run this script against managed production or add startup-time DDL.
Copying development test rows is not required.

The signaling service currently supports exactly one server process. For an
Autoscale test deployment, set the maximum number of machines to one. This is
not qualification of rolling deployments or scale-to-zero background behavior.
Keep STUN/TURN acceptance separate: without configured traversal infrastructure,
begin device testing on the same Wi-Fi; do not claim cross-network delivery.

APNs key loading validates PKCS#8/P-256 and preserves the key bytes across
ordinary, escaped-newline or single-line PEM formatting. Provider permission,
topic alignment and actual APNs delivery still require signed-device evidence.
Run `pnpm --filter @workspace/api-server run test:apns-key` for format regression
coverage. The parser and startup errors must never disclose credential content.

Apple signing configuration for the native source:

- Enable Push Notifications for the existing app identifier and signing profile.
- Enable the remote-notification background mode and configure the appropriate
  APNs entitlement in the signed build.
- Keep APNs signing keys on the server only.
- Test notification permission denial, late/missing pushes, device lock,
  user force-quit, limited background runtime and resume on next launch.
- Do not use PushKit/VoIP pushes for message transport.

Before activating the mode, update the public website, Trust Center and privacy
documentation to disclose routing metadata, push providers and optional TURN.
Do not retain a blanket serverless claim for that online mode.

## Verification commands

```sh
node artifacts/cryptlink/scripts/test-transport-inbox.mjs
pnpm --filter @workspace/cryptlink run test:transport-client
pnpm --filter @workspace/cryptlink run test:background-transport
pnpm --filter @workspace/cryptlink run test:app-privacy
pnpm --filter @workspace/cryptlink run typecheck
pnpm --filter @workspace/api-server run test:transport
pnpm --filter @workspace/api-server run typecheck
```

Native control-vector verification:

```sh
cd artifacts/cryptlink/crypto/olm-qualification
GLIBC_TUNABLES=glibc.rtld.optional_static_tls=1048576 \
  rustup run 1.99.1 cargo test --locked --features native transport_control --lib
```

The background wiring test is static source/configuration verification, not
executed Swift/APNs/WebRTC testing. The Rust control tests include a ciphertext
vector produced by the shipped JavaScript noble implementation. Neither proves
native serialization or a signed-device session.

The latest retrieved managed iOS build failed because a private audio C import
leaked into the pod's serialized Swift module. That import is now
implementation-only, with an actual host Swift producer/consumer regression
test (`test:native-module-import`, requires `SWIFTC_BIN` or `swiftc` on PATH).
A new managed Apple build is still required; see the acceptance record for the
specific failure and the evidence boundary.

With an available host Swift interpreter, run the actual selection policy:

```sh
SWIFT_BIN=<path-to-host-swift> pnpm --filter @workspace/cryptlink run test:background-selection
```

The client-contract tests use real WebCrypto Ed25519 signatures verified by the
Node server verifier, with IndexedDB persistence emulated by fake-indexeddb.
The server suite additionally drives the shipped HTTP/WebSocket client against
real local HTTP/WebSocket handlers and development PostgreSQL. These tests
do not establish physical-device behavior. The browser fixture in
`scripts/transport-browser-fixture.ts`, bundled for test injection only, uses
the shipped PQ WASM engine and real RTCPeerConnection/DTLS channels. It verifies
exporter agreement, cross-contact rejection, encrypted signaling, durable
receipt, deduplication, retirement barriers and no automatic Read. Its signaling
relay is in-memory; the server suite separately tests real HTTP/WebSocket paths.
Signed-iPhone/native credential execution and background behavior remain untested.

The inbox tests use **fake-indexeddb** for transactional failure/reopen/quota
scenarios and the actual shipped PQ WASM engine for import/deduplication.
The server integration tests use the development PostgreSQL database and local
HTTP/WebSocket peers, with synthetic device identities. They do not contact APNs,
Web Push or TURN and do not establish device/background acceptance.
