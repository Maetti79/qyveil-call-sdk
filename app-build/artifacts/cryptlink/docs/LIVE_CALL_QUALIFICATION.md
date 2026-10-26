# Live-call qualification

Inspection date: 25 October 2026.

**Task remains incomplete. No live audio/video call implementation or
post-quantum media capability is released by this inspection.**

## Product requirements

- One shared, bidirectional audio/video call screen.
- Qyveil logo and name at the top, also on full-screen image and audio views.
- An experimental Peer-to-Peer settings section, separate audio/video switches,
  and an authenticated error to the caller when the recipient disables the
  requested type. A timeout is not proof that a type is disabled.
- Calls only over local Phone-to-Phone or WebRTC Peer-to-Peer with STUN/TURN.
- No automatic PIN-lock interruption during an active call or open modal.
  The existing manual-lock, capture-protection and protected-key boundaries
  must not be bypassed to achieve this.
- Preserve the existing verified pairing. Fresh call keys and live media
  require their own qualified security path; encrypted messages alone do not
  secure RTP audio/video.

These requirements are not implemented by this qualification document.
Background/locked-device calling still requires a separate lifecycle decision.

## Inspected shipped dependency

The installed `react-native-webrtc` 155.0.1 podspec depends on
`JitsiWebRTC ~> 155.0.0`.

Inspected iOS binary distribution:

- <https://github.com/jitsi/webrtc/releases/tag/v155.0.0>
- Asset: `WebRTC.xcframework.zip`
- SHA-256: `bfc104ed2d3afb4285f4502aa949f1b44a0435d6e29c377094b24ed421578f59`
- The iOS arm64 framework contains 94 public headers.
- Crypto options expose `sframeRequireFrameEncryption`, but the public headers
  do not expose a matching sender/receiver frame-cryptor attachment API.
- The installed React Native bridge also does not provide encoded-frame
  transforms or frame-cryptor methods.

Setting a “require encryption” option does not implement a frame encryptor.
Do not enable ordinary RTP calls and describe them as the requested
post-quantum-protected media.

## Alternative binary versus source

Inspected alternative distribution:

- <https://github.com/livekit/webrtc-xcframework/releases/tag/150.7871.03>
- Asset: `LiveKitWebRTC.xcframework.zip`
- SHA-256: `5727a03c32ed902da570b699e3983e3fb4bfe853ab4da045af70912a7db44557`
- Published 5 October 2026.
- The iOS arm64 framework contains 112 public headers.
- It exposes sender/receiver `RTCFrameCryptor` APIs, a key provider, and an
  explicit discard-when-not-ready option. Objective-C names use the `LK`
  prefix; do not assume this package requires replacing the existing SDK.
- Its public key-provider header **does not expose an explicit key-size
  initializer**.

The upstream `webrtc-sdk/webrtc` branch `m150_release`, inspected on the date
above, contains a newer `keySize:(int)keySize` initializer. Its existing
initializer delegates to that initializer with `keySize:128`.

Source references (mutable branch, not a pinned binary qualification):

- <https://github.com/webrtc-sdk/webrtc/blob/m150_release/sdk/objc/api/peerconnection/RTCFrameCryptor.h>
- <https://github.com/webrtc-sdk/webrtc/blob/m150_release/sdk/objc/api/peerconnection/RTCFrameCryptorKeyProvider.h>
- <https://github.com/webrtc-sdk/webrtc/blob/m150_release/sdk/objc/api/peerconnection/RTCFrameCryptorKeyProvider.mm>

The inspected frame-cryptor sources carry Apache-2.0 notices. This is not a
complete license/notice inventory of either compiled SDK.

**Decision:** Target explicit AES-256 media protection. Do not infer a
256-bit media cipher merely from a 32-byte input secret, the generic
`AesGcm` enum, or the presence of the new API in a different source revision.
The alternative binary is not yet qualified for that target.

## Reproducing the header check

Download the exact release assets outside the repository, then run:

```sh
node artifacts/cryptlink/scripts/qualify-call-media.mjs /path/to/WebRTC.xcframework.zip
node artifacts/cryptlink/scripts/qualify-call-media.mjs /path/to/LiveKitWebRTC.xcframework.zip
```

The tool reports the ZIP checksum and public API evidence. Exit code 2 means
a required API is absent, 1 means the inspection failed, and 0 means only that
the named API prerequisites appear present. **Even exit code 0 is not proof
of AES-256 execution, secure key exchange, Apple linking, device operation,
or release readiness.** The report always sets `releaseReady` to false.

## Required next qualification

1. Obtain a reproducible, pinned iOS SDK build exposing the explicit 256-bit
   key-size API. Audit notices and decide whether to isolate the namespaced
   SDK for calls rather than replace the proven message-transport dependency.
2. Compile and link a minimal native sender/receiver on Apple SDKs; verify the
   actual selected AES-256 implementation, not just the Objective-C selector.
3. Establish fresh authenticated, post-quantum-protected call keys with
   call/direction/track separation, confirmation, replay protection and
   bounded key lifetimes. Do not reuse the background transport secret as a
   media key or make PIN-protected message keys background-accessible.
4. Prove that missing keys, modified frames and unsupported peers never emit
   unprotected media. Test actual encrypted frames, not only signaling JSON.
5. Qualify real-time local Phone-to-Phone separately: the existing local
   packet/file bridge does not establish low-latency duplex media support.
6. Only then integrate the shared call UI and enforce both recipients'
   settings. Complete native build, two-iPhone, TURN and regression checks
   before releasing the feature.

No SDK dependency, encryption primitive, message storage, transport endpoint
or existing pairing was changed during this inspection.

## Native candidate build preparation

`../crypto/call-qualification/README.md` describes the now-prepared isolated
Apple SDK build runner, pinned source inputs, local qualification tests and
manual-only CI workflow.

Further source inspection found a missing copy of the
`discard_frame_when_cryptor_not_ready` policy in the pinned upstream options
copy constructor. The candidate includes a clearly identified local fix and
tests for it. This does not change the SDK shipped by the app.

Preparation and host-side checks do not mean the native build has run:
there is no new qualified iOS framework or working call feature yet.
