# Isolated native call-SDK candidate

This directory prepares an **experimental SDK candidate**, not a working call
feature. A separate, opt-in Expo qualification module can link the candidate
beside the existing transport SDK. Calling remains unavailable.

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

The pinned candidate in `candidate-lock.json` completed an Apple Actions build:
13 selected host tests passed; device and simulator SDKs built; both standalone
probes compiled and linked. No probe, RTP-frame test or app integration was
executed on an iPhone. This is not release approval.

## Verify and optionally integrate the returned candidate

The complete returned bundle is archived privately in App Storage, addressed by
its SHA-256. It is not publicly served and does not expire with Actions artifacts.
Build outputs and extracted SDK caches are excluded from Git and server publishing.

```sh
# Replit only: restores the private bundle through managed storage credentials.
node scripts/src/call-sdk-storage.mjs restore

# Verify source pins, local input hashes, named native tests, receipts,
# SDK hashes, license files, headers, and device/simulator Mach-O platform tags.
PYTHONDONTWRITEBYTECODE=1 python3 artifacts/cryptlink/crypto/call-qualification/import_candidate.py \
  generated-artifacts/call-sdk/github-candidate.zip --install
```

For a Mac, download `qyveil-call-sdk-candidate` from the pinned Actions run into
the same `generated-artifacts/call-sdk/github-candidate.zip` location and run the
Python command with Node.js available. No storage credential needs to leave Replit.
The importer refuses changed bundles, changed local SDK qualification inputs,
unsafe archive entries and an existing Vendor cache.

The local module `modules/qyveil-call-candidate` has an explicit test-build
opt-in in `integration-build.json`. The current configuration includes the
candidate for the next native integration test; **calling remains disabled**.
Its status always reports `callsAvailable=false` and `releaseReady=false`.
Set `includeSDKForIntegrationTest` to `false` to return to an SDK-free build.
An explicit process environment `QYVEIL_INCLUDE_CALL_SDK=0` or `1` overrides that
build configuration. No SDK enable flag is required in the cloud environment
for the current opted-in test build.
The podspec rejects a missing cache or any cache file mismatch and links both
namespaced call and existing message SDKs. It must never silently produce a
green test from app configuration alone.

### Next TestFlight integration test

1. The verified `modules/qyveil-call-candidate/ios/Vendor` cache must exist
   **before uploading** the mobile build. It is currently installed in this
   workspace. After a fresh checkout, restore/import it using the commands above.
2. The currently installed `create-launch` uploader walks regular files under
   the app directory, including this cache; its exclusion filter skips
   `node_modules`, `.git`, `.expo`, Pods and native build output, not `Vendor`.
   Git exclusion keeps the large cache out of checkpoints, while `.replitignore`
   excludes it from the unrelated website/server deployment. A different build
   uploader must explicitly include the cache. Do not publish it or send
   private storage credentials to a build service.
3. Build/upload the iOS app through the existing Launch flow. This is the
   **first whole-app linking test** of the two SDKs, not a guaranteed successful
   Apple archive. A compile/link failure is diagnostic evidence to investigate.
4. Install the new build, unlock Qyveil and open **Settings → Experimental →
   Call SDK · integration test → Run SDK test** (German labels are localized).
5. Record the installed app version/build and the result. A passing result
   confirms only the included native SDK, key-provider fixture, separate class
   identities and requested 256-bit configuration. It does not prove actual
   media encryption, full transport coexistence or post-quantum call security.

Browser/Expo Go/older builds show an unavailable explanation instead of a fake
success. Tests run only on button press, use synthetic data, never request
microphone/camera permissions and never start a call. Results stay in component
memory; no diagnostic payload is sent to a server.

The module's explicit `runQualification` method exercises only synthetic
key-provider fixtures and distinct SDK classes. It accepts no call keys,
starts no capture/peer connection and returns no key bytes. It does not run
automatically at startup. A successful response is **not** a media encryption,
coexistence-behavior or call-security qualification.

## Results and remaining gates

### Extended iPhone packet qualification

The integration button now also exercises the shipped native
`LKRTCDataPacketCryptor` using independent sender/receiver key providers and
public fixed test data. It checks round-trip, modified ciphertext/IV, wrong
key index, missing keys and wrong keys, then checks that a valid packet still
opens. JavaScript independently derives the fixture key with HKDF-SHA256 and
opens the returned public ciphertext using AES-256-GCM. A native
`requestedKeyBits=256` flag alone cannot satisfy this check; an actual AES-128
fixture fails. No real application keys or plaintext messages are accepted.

This extends the existing **Settings → Experimental → Run SDK test** action.
It needs a new native build; older native modules are explicitly marked as
outdated rather than being credited with the new checks. These are packet
primitive tests, not evidence of RTP/codec frame encryption or secure calls.

Offline UI/reference checks use Node/OpenSSL-generated ciphertext, including
an AES-128 negative fixture, not self-generated output from the app verifier:

```sh
pnpm --filter @workspace/cryptlink run test:call-sdk-settings
```

### Actual encoded-frame transformer tests

`media_frame_tests.inc` exercises the pinned SDK's real
`FrameCryptorTransformer` with synthetic encoded audio and VP8 key/delta
frames. Only the frame inputs and metadata are mocked; encryption,
decryption and frame transformation are the real SDK implementation.
It checks AES-256 wire output using independent AEAD opening, round-trip,
authenticated header/payload/IV tampering, wrong index, wrong/missing keys and
empty-frame rejection. A frame-destruction barrier confirms completion of
negative drop paths instead of guessing from a timeout.

Run on the Apple Silicon worker **after** the existing isolated SDK build:

```sh
python3 artifacts/cryptlink/crypto/call-qualification/run_media_tests.py \
  --work-dir /absolute/path/to/the-completed-isolated-sdk-build
```

The workflow in this workspace includes that separate step and uploads its
own `qyveil-call-media-frames` evidence. Syncing an SDK-only GitHub handoff
must include the new runner, frame include and updated workflow. Merely
running an older workflow does not execute these tests.

If the GitHub connection cannot write active workflow files, the SDK-only
repository's `docs/qualify-call-sdk.yml` contains the complete replacement.
Copy that file into `.github/workflows/qualify-call-sdk.yml` using GitHub's
editor, then manually run **Qualify experimental call SDK**. Uploading the test
sources alone does not activate the additional step.

The runner verifies pinned checkout revisions and production crypto-source
hashes, restores the original test translation unit on success/failure,
requires all five named tests to have actually completed, and refuses stale
result directories. It leaves the installed SDK/cache and original trusted
candidate receipt unchanged. Results explicitly distinguish host frame
transforms from network RTP, iOS media and authenticated call-key tests.
Local report/gating checks do not compile or execute those native frames:

```sh
PYTHONDONTWRITEBYTECODE=1 python3 artifacts/cryptlink/crypto/call-qualification/test_media_runner.py
```

Neither test path enables calls. Fresh authenticated post-quantum-protected
call-key establishment, actual iOS media and two-device calls remain separate
requirements; the host test suite is not a working media/calling feature.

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
