# Encrypted image attachments

## Implemented contract

- Attachment menu: image or location. Images are separate messages (no caption).
- JPEG conversion: maximum long edge 1600px, no upscaling; orientation applied
  before re-encoding; EXIF metadata is not copied. JPEG quality is reduced from
  0.8 if needed to fit the 1 MiB plaintext ceiling.
- Each image uses a fresh AES-256-GCM key and 96-bit nonce from the platform
  random source. The authenticated manifest binds connection, message,
  sender, recipient, MIME type, dimensions, length and SHA-384 ciphertext hash.
- The small, versioned image manifest is the application content of the
  existing MLS message. Its key is therefore inside the existing password
  envelope when enabled; one-time handling uses the existing MLS replay and
  consumption state. The MLS suite and text limits are unchanged.
- Only ciphertext and non-secret routing references are saved in the image
  sidecar store. Image keys are never written there. The normal encrypted
  message vault retains the manifest.
- Images can be sent and resent only via Push/P2P or local Phone-to-Phone.
  Push notifies; it does not carry the image. No Share, Copy, QR or Audio
  image controls. The export handler also rejects those methods.
- WebRTC sends an authenticated-session-bound start frame followed by bounded
  16 KiB binary blocks. The locked iPhone receiver only queues ciphertext.
  It acknowledges after durable queue commit, not after display/decryption.
- Local MultipeerConnectivity uses a bounded binary container. As before,
  its acknowledgment means transfer to the peer, not successful import.
- On failure, retries reuse the existing ciphertext. A new connection retries
  the complete image; cross-session partial-resume is not implemented.
- Receive verifies the ciphertext digest, AES-GCM tag, authenticated message
  binding and JPEG dimensions before displaying. No external image URL is used.
- iOS displays through the guarded native reader, cleared on conceal. Images
  have no plaintext-copy action. Browser display is development-only and does
  not provide iOS device protection.
- Separate ciphertext store: 32 images / 24 MiB total. Receipt queue: 32 MiB
  aggregate bound. Existing message-count and contact limits remain.
- Delete, retire, panic clear and reset also clear corresponding image sidecars.
  An interrupted operation can leave orphaned ciphertext; it contains no key.
- New iOS binary required for image preparation, protected rendering, binary
  nearby transport and background image reception. An old peer rejects the
  unsupported image transfer; a notification alone is not success.

## Verification and limits

`test-image-mls.mjs` uses the real built PQ WASM engine for ordinary, password,
one-time and combined image-key messages; wrong passwords do not consume the
message; ciphertext retry is stable and consumed imports are rejected.

`test-transport-reconnect.mjs` exercises binary image frames, assembly and the
durable inbox with mock radios, alongside the existing reconnect tests.
`test-attachment-primitives.mjs` checks AES-GCM integrity, binding, dimensions,
binary bounds and location text helpers. The transfer component, queue,
background source checks, privacy source checks and TypeScript checks run too.

These are not an Apple archive, Swift typecheck, real-radio test or security
certification. The attempted browser UI test was blocked by camera pairing.
Picker interaction, native JPEG output, actual iPhone background scheduling,
native image display/capture behavior and device-to-device image delivery
still require a fresh signed build and device evidence.
