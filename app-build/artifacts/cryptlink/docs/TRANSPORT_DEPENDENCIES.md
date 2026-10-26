# Foreground WebRTC dependencies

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
