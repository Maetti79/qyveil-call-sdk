# Secure transport setup

## Product contract

One QR-verified contact and one existing hybrid post-quantum MLS message channel
are used across animated QR, audio, Share/links, nearby phone-to-phone and
Push-assisted Internet WebRTC. These paths transport the existing encrypted
packet; they do not negotiate independent message keys.

Nearby or audio contact exchange does not replace the QR identity-verification
step. Names, server registration and notification permission are not proof of
contact identity.

## Normal Push setup

1. Pair and complete QR verification.
2. Each user explicitly enables Push in Settings and grants iOS permission.
3. Each installation registers its separate transport identity and APNs token.
4. Contact-authenticated routing records are exchanged automatically.
5. Sending checks local registration, the peer's subscription and reciprocal
   permissions before placing a new message in the delivery queue.

No routing-document copy/paste or user-entered server address is needed.
An unavailable server is reported separately from an incomplete peer setup.
An established route cannot silently be replaced with a different identity.

Disabling Push stops the native worker and revokes its subscription.
Queued ciphertext is retained rather than described as delivered or discarded.
When a peer is no longer ready, automatic retries wait for readiness to return.

## Security boundaries

- Routing capabilities are directional HKDF-SHA256 outputs derived from the
  existing, verified contact's transport exporter secret.
- Setup records use the existing control AEAD, bound to the connection, epoch,
  transcript and sender/recipient identities. The server cannot substitute an
  unauthenticated peer route.
- Server device authentication remains Ed25519. This is infrastructure
  authentication, **not** post-quantum contact authentication.
- Message plaintext and MLS message-decryption keys are not uploaded.
- Separate device-bound transport credentials support locked-device receipt.
  Native receiving still requires an authenticated peer binding.
- Acknowledgement follows durable ciphertext storage, not APNs acceptance.
  PIN entry and an explicit read action still protect plaintext.
- Post-quantum preparation concerns the existing application cryptography;
  it does not make APNs, TLS, DTLS or TURN post-quantum protocols, nor establish
  a general security certification.

## Backend metadata

The rendezvous table stores opaque encrypted setup records, their opaque lookup
capabilities, installation ownership and expiry. It is **not** a message mailbox.
Records expire after 14 days without refresh. Lookup rejects expired records;
the running owner's regular cleanup removes them.

Records have bounded size, an eight-active-record per-installation limit,
ownership checks and signed requests. Peer readiness requires both directional
permissions and a live peer installation with a subscription.

The bundled additive migration creates this transport-owned table during
exclusive-owner startup. Publishing does not require copying the development
database or deleting message data.

## TURN

The existing relay keeps secret-based, expiring client authentication, blocked
private/loopback/multicast destinations, a bounded UDP relay range and its
existing UDP/DTLS/TLS listeners. The unused administration console is now
explicitly disabled, with a root-only configuration backup made before restart.
Mail service and firewall configuration were not changed.

TURN relays the already encrypted traffic. Relay access is not contact
authentication; a successful TURN allocation is not message delivery.
Networks that block the configured relay ports can still prevent connectivity.

## Verification and release

Automated checks exercised actual control cryptography, a disposable PostgreSQL
database, the built HTTP API and the automatic setup service. They cover
tampering, cross-contact records, replay, route replacement, ownership, quotas,
expiry cleanup, mutual consent, peer-disabled/offline/local-opt-out states and
registration-before-queueing. Existing QR, nearby pairing, audio PCM loopback,
received-ciphertext storage, message-time and native-source checks also passed.

Swift syntax parsing and source assertions are not an Apple SDK compile,
signed-build test or real-device notification test. Audio PCM loopback is not
an acoustic iPhone test.

Publish the backend first, then create a **new iOS build**. Native registration
and signed-request support changed; a JavaScript-only update is insufficient.
Older native builds are detected rather than treated as successfully configured.

On two iPhones, verify:

- Both paired and Push enabled: generic notification reaches the recipient;
  ciphertext receipt is acknowledged only after storage.
- Peer Push disabled: sending reports incomplete peer setup, not delivery.
- Server unreachable: a service/connection error, not “peer disabled.”
- Locked recipient: ciphertext can queue; notification taps do not bypass PIN.
- Retries after network changes preserve the same encrypted message and do not
  create duplicate messages.
- Switching among QR, Share, audio, nearby transfer and Internet transport keeps
  the same contact and message protocol.

These device acceptance checks remain necessary before claiming native
end-to-end delivery for this build.
