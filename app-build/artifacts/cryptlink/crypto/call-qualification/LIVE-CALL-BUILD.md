# One combined iOS live-call test build

## Prepared in the app

- Separate experimental audio/video receiver switches (both off by default).
- Foreground incoming-call accept/reject and a shared bidirectional call screen.
- Reuse of the verified contact's existing Push → authenticated P2P signaling.
- Separate native media peer with STUN/TURN, not QR/share/acoustic transport.
- Microphone, speaker, camera, flip and hangup controls; native video surfaces.
- Audio starts on the system route (normally the receiver); video requests the
  loudspeaker. The speaker control releases or requests that override without
  changing call keys. Headset/Bluetooth routing still needs device testing.
- Persisted call-type changes revoke matching pending/active calls immediately;
  unrelated media preferences do not interrupt a call. Late control results from
  an old call cannot update or terminate a later call.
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

## Qualified SDK imported for the combined test build

The previous SDK did **not** have the truncated-frame fix.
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

The corrected SDK completed its Apple qualification successfully. Its returned
report contains 19 passing native tests, including all mandatory frame tests.
The ARM64 device/simulator SDK and standalone Apple compile/link probes passed.
The complete returned bundle, source/test hashes, native slice metadata and file
inventory were verified during import. A checksum-verified private archive is
retained separately from the ignored native Vendor cache.

Experimental live calls are enabled in the integration configuration for the
next combined test build. This is not whole-application Apple linking, actual
probe execution on a device, RTP-network testing or two-iPhone call evidence.

## Next sequence

1. SDK qualification, private archival and checked import are complete.
2. SDK preflight, type checking, controller tests and podspec/integration checks
   pass. CocoaPods still independently refuses a missing or modified SDK.
3. Make one combined TestFlight build and test audio/video in both directions,
    receiver-disabled rejection, settings changes, deny permissions,
    mute/speaker/headset/camera/flip, hangup,
   background/lock/capture, Wi-Fi/mobile and forced TURN.

Passing controller tests use simulated native media. Host frame tests and
standalone SDK Apple compile/link probes do not establish that the complete app
archives successfully, actual RTP delivery, two-iPhone call behavior or independent
certification of the complete post-quantum call protocol.
