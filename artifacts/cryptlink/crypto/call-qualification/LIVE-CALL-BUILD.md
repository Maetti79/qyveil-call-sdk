# One combined iOS live-call test build

## Prepared in the app

- Separate experimental audio/video receiver switches (both off by default).
- Foreground incoming-call accept/reject and a shared bidirectional call screen.
- Reuse of the verified contact's existing Push → authenticated P2P signaling.
- Separate native media peer with STUN/TURN, not QR/share/acoustic transport.
- Microphone, camera, flip and hangup controls; native video surfaces.
- Per-call RFC 9420 exporter keys from the unlocked hybrid MLS group, never
  the cached background transport secret. Fresh nonces, both identities, the
  connection/session, media mode and both SDP hashes bind the exporter context.
- Separate directional audio/video keys, AES-256-GCM frame cryptors, mutual
  confirmation before activation, and no clear-media fallback.
- Native shutdown on background, device protection, capture and interruption.
- Native Apple ARM64 device/simulator Rust libraries have been regenerated.

The exporter uses the existing hybrid post-quantum MLS group. This is not a
new standalone post-quantum KEM exchange or automatic MLS epoch renewal per call.
Local-only MultipeerConnectivity calling and CallKit/locked-device ringing are
not implemented. Push wakes the recipient; they must open/unlock the app.
Calls terminate if the authenticated signaling session expires or disconnects.

## Blocker before spending an iOS build

The previously imported SDK does **not** have the truncated-frame fix.
The pinned upstream decryptor reads its two-byte trailer before checking the
input length and can subtract IV/trailer lengths from an undersized buffer.
The local SDK patch now rejects incomplete AES-GCM frames before these reads
and checks the post-RBSP buffer before subtraction.

Patch application uses `git apply --check` followed by `git apply`, both locally
and on the Apple worker. Expanded context identifies the decryptor rather than
the similar encryption code. The complete patch is checked before either file
is modified. Reproduce against downloaded files from the locked WebRTC revision:

```sh
python test_runner.py --upstream-header /path/frame_crypto_transformer.h \
  --upstream-source /path/frame_crypto_transformer.cc
```

This checks the resulting source hash, placement, and rejection of already
patched or incompatible sources. It is not an execution of the media tests.

Before fetching WebRTC, the builder also runs `test_media_runner.py`. Its
wire-layout preflight compiles the actual fixture's span-range helper with
Clang's unsafe-buffer warnings as errors and runs bounds checks under ASan
and UBSan. This does not replace compiling and running the full Apple fixture.

The SDK builder now requires actual frame-transformer tests, in addition to
the existing key-provider and data-packet checks:

- Audio, video delta and video key-frame AES-256 round trips.
- Tamper, wrong-key and missing-key rejection.
- Empty/truncated audio/video frame rejection, including one-byte frames.

These C++ tests have **not** yet executed for the patched SDK. The source patch
has been checked against the exact pinned upstream files. The old candidate
is deliberately not relabeled or accepted as the corrected one.

## Next sequence

1. Run the SDK repository's GitHub Actions qualification on its updated `main`.
   The main builder itself now requires the media tests, even if the optional
   supplemental workflow step has not been copied into the active workflow.
2. Inspect the complete passing receipt and import that SDK candidate with the
   existing importer. Update the trusted candidate lock only from that artifact.
3. Set `includeExperimentalLiveCalls` to `true` in the app integration config.
   CocoaPods independently refuses an SDK without the current patch and passing
   media/truncation evidence.
4. Run `node artifacts/cryptlink/scripts/check-live-call-build.mjs`, type checking
   and the native integration checks **before** starting the paid iOS build.
5. Make one combined TestFlight build and test audio/video in both directions,
   receiver-disabled rejection, deny permissions, mute/camera/flip, hangup,
   background/lock/capture, Wi-Fi/mobile and forced TURN.

Passing controller tests use simulated native media. Passing host frame tests
is not Apple compilation, real RTP delivery, two-iPhone evidence or independent
certification of the complete post-quantum call protocol.
