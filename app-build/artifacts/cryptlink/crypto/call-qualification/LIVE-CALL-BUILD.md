# One combined iOS live-call test build

## Prepared in the app

- Separate experimental audio/video receiver switches (both off by default).
- Foreground incoming-call accept/reject and a shared bidirectional call screen.
- Opening the outgoing call screen only selects a contact: the user must
  explicitly choose audio or video with audio before signaling/media starts.
- Live local/remote audio-level indicators use the bounded native statistics,
  never simulated waveforms. Missing measurements are shown as unavailable.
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

The first two-iPhone trial (iPhone 17 ↔ iPhone 15, both directions) displayed
video, but delivered no audible call audio; switching cameras and toggling the
speaker crashed the app. The native bridge now uses WebRTC's locked audio-session
configuration and explicit audio-unit lifecycle, and sequences camera changes
after capture-stop completion. The follow-up device report confirms no app
crash and working camera switching, but still no audible audio. After persistent
route configuration and remote-track activation were added, the user observed
microphone and receiving levels, rising sample counters and 100% volume, but
still silence. These readings are not proof of audible output.

The next correction uses the explicit platform-default ADM factory initializer
to expose the actual audio device. After protected activation, it checks playout
initialization/running state, initializes and starts it only if needed, and
fails the call if output cannot start. ADM operations run outside the session
configuration lock to avoid worker-thread lock inversion. Diagnostics now expose
actual ADM playback/recording booleans, not inferred state from RTP activity.
The SDK binary, frame cryptors and encryption protocol are unchanged.
On 2026-10-27, the user explicitly confirmed that both audio calls and video
calls with sound work iPhone to iPhone after the playout correction. This
supersedes the earlier silent-audio result for the tested setup. Exact build,
duration, caller directions, individual routes and lifecycle/security cases
were not specified by this confirmation and remain separate checklist items.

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
combined test build. The owner reported successful complete unsigned iOS
compilation through GitHub on 27 October 2026. This is separate from signed
installation, actual RTP-network testing or two-iPhone call evidence.

## Next sequence

1. SDK qualification, private archival and checked import are complete.
2. SDK preflight, type checking, controller tests and podspec/integration checks
   pass. Complete unsigned GitHub compilation has also succeeded. CocoaPods
   still independently refuses a missing or modified SDK.
3. Expo Publish remains blocked with an open support ticket. Once a signed
   build is available, use [the combined device checklist](TESTFLIGHT-CHECKLIST.md).
   Test audio/video in both directions,
    receiver-disabled rejection, settings changes, deny permissions,
    mute/speaker/headset/camera/flip, hangup,
   background/lock/capture, Wi-Fi/mobile and forced TURN.

Passing controller tests use simulated native media. Neither those tests nor
successful unsigned app compilation establish actual RTP delivery, two-iPhone
call behavior or independent certification of the complete post-quantum call protocol.
