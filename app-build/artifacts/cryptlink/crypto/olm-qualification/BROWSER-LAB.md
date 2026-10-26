# Development browser ↔ iPhone messaging

The development entry point `/ratchet` pairs with the iPhone's normal Qyveil
messaging screen using `qyveil-messages-olm2` and `cryptlink://ratchet?packet=`.
Browser keys, sessions, contacts and messages now persist across reloads and
compatible code updates on the same browser origin. No native security behavior
is changed or bypassed. The installed iPhone build must support this protocol.

Pair by scanning the other device's displayed contact QR in each direction.
Then share the encrypted message link and paste it into the receiving device.
Only the offer creator can send the first message.

The isolated `/ratchet-lab` remains a separate protocol domain. The historical
instructions below describe that lab, not normal messaging.

The browser home screen now links to **Ratchet-Testlabor / Open Ratchet test lab**.
The same page is available at `/ratchet-lab`. On the iPhone open **Settings →
Open isolated test lab**, not the normal message screen. An installed TestFlight
build that already has the isolated lab does not need a wire-protocol change.

## Pair and exchange test messages

1. On both devices acknowledge test-data-only use.
2. Choose **Start a connection** on A and **I received a link** on B.
   Scan A's QR or paste its entire invitation link on B and choose **Join**.
3. Copy/scan B's answer into A's answer field and choose **Use answer**.
   On B, choose **Next: compare codes**.
4. Compare both safety codes directly, then type the other device's code and
   choose **Codes match – confirm** on each device. Confirmation is local;
   neither device claims to know that the other person verified the code.
5. A sends first using **Encrypt**. Copy/scan the encrypted link into B's
   received-message field, choose **Add**, then explicitly **Read test
   message**. B can now send a reply.
6. An unchanged packet can be shared again. Duplicate imports do not consume
   another ratchet step. The reader hides after 15 seconds, on hiding the page,
   app lock, or an explicit hide action.

The browser displays its outgoing link in a selectable field as well as offering
copy/share. Large packets can exceed QR capacity; use the complete link then.

The overview resumes existing connections without replacing keys. Errors appear
beside the operation that failed. Management and limits are collapsed; explicit
whole-store erasure is also available under the initial acknowledgement details
for recovery when the engine cannot open. Nothing resets automatically.

An already installed iPhone build may still have the older labels: **Create
offer**, **Accept offer**, **Accept answer**, and **Import test message**. Its
wire protocol is unchanged; the wizard UI itself requires an updated iPhone build.

## Security and storage boundaries

- WebAssembly runs the same Rust dispatcher, schemas and pinned vodozemac
  full-MAC Olm engine as the native lab. No JavaScript ratchet reimplementation.
- A dedicated Web Worker owns the in-memory state. It fetches the WASM/module
  assets initially; pairing/encryption/decryption make no backend requests.
- Versioned snapshots are encrypted with AES-256-GCM in IndexedDB, with
  authenticated protocol-domain context and a nonextractable WebCrypto key.
  The key is stored alongside ciphertext; this is browser-local protection,
  not PIN-derived encryption or iOS Keychain security.
- An origin-wide Web Lock serializes each read/advance/save across tabs.
  The worker restores the latest snapshot before each operation and releases
  results only after the IndexedDB transaction commits. Failed saves release
  no packet/plaintext; corruption or unsupported versions never auto-reset.
- Reloading or closing retains committed peers and messages. A different origin,
  clearing browser data or private-session expiry does not. Former memory-only
  sessions cannot be recovered after their worker is gone and need one new
  pairing. App PIN preferences remain separate.
- Each browser peer fixes its protocol domain at construction. The normal
  development peer accepts the real-message domain; isolated lab peers still
  reject it. Cross-domain joins/imports are rejected. The iPhone adapter is unchanged.
- Browser screen capture protection, Keychain policy and reliable memory
  erasure are not promised. Extensions or hostile same-origin JavaScript can
  compromise browser data. This is not a replacement for iPhone privacy tests,
  real confidential messaging or independent security review.
- Erase inside this lab affects its browser worker only, not the app PIN, legacy
  browser data or the peer's iPhone storage.

## Build and check

Install Rust 1.89.0 and wasm-bindgen-cli **0.2.129** (matching Cargo.lock), then:

```sh
bash artifacts/cryptlink/crypto/olm-qualification/tools/build-web-lab.sh
cargo +1.89.0 test --locked --manifest-path artifacts/cryptlink/crypto/olm-qualification/Cargo.toml --features native
cargo +1.89.0 build --locked --manifest-path artifacts/cryptlink/crypto/olm-qualification/Cargo.toml --features native --example lab-interop
node artifacts/cryptlink/scripts/test-browser-ratchet.mjs
pnpm --filter @workspace/cryptlink build:web
```

Generated WASM and JavaScript live under `public/ratchet-wasm` for development.
Rebuild them whenever shared protocol code changes. Publishing does not export
the browser application; `build:web` removes stale web output. The production
server rejects browser messaging and WASM routes while serving the public
website and native assets.

The interoperability test runs the actual WASM build against the native Rust
SQLite engine over local test-process stdin/stdout, using temporary synthetic
data. It checks both pairing roles, matching codes, replies/metadata, reordering,
replay, exact resend, tampering without state consumption, and deletion.
It is **not evidence that a particular installed TestFlight binary was tested**.