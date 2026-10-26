# Isolated native call-SDK candidate

This directory prepares an **experimental SDK candidate**, not a working call
feature. Nothing here is imported by the Expo app or its existing transport
pod. Calling remains unavailable.

## Why a separate build

The shipped Jitsi SDK does not expose the required native frame-cryptor API.
The inspected published LiveKit SDK exposes frame cryptors but not an explicit
256-bit key-size selector. The pinned newer source does expose that selector.

We keep the existing message-transport SDK unchanged and build the upstream
`LK`-namespaced `LiveKitWebRTC` candidate separately. Coexistence in the actual
Expo application still needs a link/regression test; namespacing alone is not
proof of compatibility.

`source-lock.json` pins WebRTC, its upstream build tooling and depot_tools.
The build disables depot_tools self-update, verifies the checked-out commits
and records the resolved DEPS revisions, Xcode version and local file hashes.
This makes inputs traceable; **it is not a claim of bit-for-bit reproducible
binaries** across Xcode versions or machines.

## Additional source finding and local fix

The pinned upstream `KeyProviderOptions` copy constructor omits
`discard_frame_when_cryptor_not_ready`, even though the transformer consults
that option when no key is available. We must not rely on an uninitialized
copy of this policy.

`patches/preserve-discard-policy.diff` initializes the copied flag from the
original. This is a **local candidate fix**, not an upstream release or audit.
The patch does not introduce a new cryptographic algorithm.

The pinned upstream Apple namespace patch also leaves two hard-coded `WebRTC`
executable names in the iOS framework/dSYM merge step. The runner repairs these
to `LiveKitWebRTC` only after checking the expected namespace and both original
expressions; unexpected or already-modified sources are rejected before writing.
This is a local packaging repair, not an upstream release or a cipher change.
The result receipt records the repaired script's SHA-256 and the result bundle
includes that script for inspection.

The local native tests require:

- copying both true/false discard policies and the 256-bit/HKDF choices;
- a 32-byte SDK-derived key using HKDF;
- real SDK AES-GCM **packet-primitive** encrypt/decrypt;
- rejection of modified ciphertext, modified IVs, unknown and wrong keys;
- a ratchet that continues to derive a 32-byte key.

These packet tests do **not** prove audio/video RTP frame encryption,
codec integration, call key establishment or interoperability.

## Offline checks

```sh
python3 artifacts/cryptlink/crypto/call-qualification/build_sdk.py --describe
python3 artifacts/cryptlink/crypto/call-qualification/test_runner.py
node artifacts/cryptlink/scripts/test-call-media-qualification.mjs
```

An optional real-source check verifies the pinned upstream header's SHA-256,
applies the local policy patch, extracts the actual options struct and compiles
its copy behavior with a host C++ compiler:

```sh
python3 artifacts/cryptlink/crypto/call-qualification/test_runner.py \
  --upstream-header /path/to/pinned/frame_crypto_transformer.h
```

This small host check is not a full WebRTC or Apple SDK build.

## Native build on Apple Silicon

Requirements: macOS, full Xcode 26+, Apple Silicon, Python 3.11+, Node.js,
Git, patch, zip, and substantial free disk space/network access for Chromium
and WebRTC sources and toolchains. No Apple signing key or APNs secret is
needed for this SDK qualification.

The upstream bootstrap downloads and executes pinned source/build tooling,
plus dependencies selected by its DEPS. Use a disposable build worker.
The runner refuses to overwrite an existing work directory, change system
settings, or download build output into ordinary tracked app sources.

```sh
python3 artifacts/cryptlink/crypto/call-qualification/build_sdk.py \
  --build --work-dir /absolute/path/to/a-new-disposable-build-directory
```

Alternatively, where `.github/workflows/qualify-call-sdk.yml` is installed,
manually run **Qualify experimental call SDK** in Actions. The minimal Mac
handoff repository keeps it only as an inactive example under
`docs/qualify-call-sdk.yml`; it requires no Actions setup.
The executable workflow is dispatch-only:
it does not run on push, does not publish a release, does not submit to Apple,
and does not change the app's CocoaPods dependencies.

The runner:

1. Explicitly initializes the pinned depot_tools Python/CIPD bootstrap without
   updating its Git revision, checks the `python-bin/python3` interpreter used
   by `gn`, then fetches upstream sources and namespace/test patches.
2. Applies the local discard-policy fix and adds the local qualification tests.
3. Builds and runs real WebRTC host crypto tests, requiring the specific
   named AES-256/local tests to complete without skips or failures.
4. Builds iOS arm64 device and simulator frameworks with generated dependency
   license inventory. Intermediate iOS output stays under
   `source/webrtc/src/out/qyveil-call-sdk-ios/` inside the disposable checkout,
   as required by the upstream build script; returned results remain in `result/`.
5. Compiles and links `SDKProbe.mm` against both iOS slices. The probe calls
   the explicit 256-bit initializer; **compilation/linking does not execute
   that probe**.
6. Packages the candidate and records its checksum plus qualification results.

The runner has not been executed on an Apple build worker yet. Its native
build path is therefore prepared, not confirmed working.

## Results and remaining gates

`result/qualification.json` records partial successes even if a later stage
fails. It always leaves `releaseReady: false`. The zipped framework includes
the local patch, a candidate notice and upstream/generated license material.
Generated results must remain outside Git; repository-local results belong
under the already ignored `generated-artifacts/` directory.

Even a successful run does **not** unlock calling. Still required:

- execute the iOS probe, then test actual protected RTP audio/video frames;
- fresh authenticated post-quantum-protected call keys, directional/track
  separation, replay/confirmation/lifetime handling and no plaintext fallback;
- recipient preference negotiation distinguishing rejection from timeout;
- real-time local Phone-to-Phone qualification;
- the shared call screen, experimental settings, safe foreground-awake
  behavior and native lifecycle handling;
- app-level SDK coexistence, signed iPhone builds and two-device tests.

The application must never infer post-quantum call readiness from a header
scan, a successful SDK build, a 32-byte secret or these preparation files.
