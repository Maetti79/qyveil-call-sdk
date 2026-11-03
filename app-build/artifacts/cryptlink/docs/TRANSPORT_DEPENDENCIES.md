# Foreground WebRTC dependencies

## Expo Doctor catalog warning

The three in-house Expo modules (`cryptlink-guard`, `qyveil-call-candidate`,
`qyveil-ratchet-probe`) are deliberately excluded only from React Native
Directory catalog lookup. Apple autolinking resolves their podspecs and Swift
module registrations. They are private application sources, not public catalog
packages. This exception does not bypass SDK inventory checks, compilation,
linking or device tests.

The separate `react-native-webrtc` New Architecture warning is **not excluded**.
The upstream Directory entry has iOS/Android metadata but no New Architecture
support declaration. That absence is not proof of incompatibility, nor proof
of support for this app's Expo/React Native versions. Keep the warning visible;
do not disable the architecture or replace the pinned WebRTC dependency just
to make Doctor green. Whole-app Apple compilation and real iPhone P2P/call tests
are the relevant evidence.

Run `pnpm run test:expo-doctor-policy` to check the narrow exception policy.

The foreground native adapter uses `react-native-webrtc` 155.0.1, resolved in
the workspace lockfile. Its package LICENSE declares MIT. Its iOS podspec
depends on `JitsiWebRTC ~> 155.0.0`; the CocoaPods Specs entry for 155.0.0 declares
the WebRTC project's BSD-3-Clause license, including binary-distribution notice
requirements. This is not an AGPL dependency or a change to the existing
OpenMLS/MPL licensing approval.

Verified sources:

- Installed `react-native-webrtc/LICENSE` and `react-native-webrtc.podspec`.
- CocoaPods Specs `JitsiWebRTC/155.0.0/JitsiWebRTC.podspec.json`.
- Existing `@noble/ciphers` and OpenMLS dependencies are reused, not replaced.

The final Apple build must retain CocoaPods acknowledgements and bundled WebRTC
third-party notices. Native framework assembly and its generated notices must be
checked in the signed-build acceptance pass; a Linux Rust archive build is not a
CocoaPods/framework-distribution verification.

Only data channels are used. No audio/video capture permissions, media tracks,
VoIP/PushKit entitlement or background-execution claim is introduced.
