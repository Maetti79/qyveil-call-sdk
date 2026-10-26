# Qyveil security and iOS readiness review

## Decision

The implementation still uses a hybrid post-quantum MLS cipher suite:
ML-KEM-768 + X25519, ML-DSA-44, ChaCha20-Poly1305 and SHA-384.
Local storage remains AES-256-GCM. Recent interface changes did not replace
these algorithms. This establishes the design in the inspected source, not
whole-system certification or proof of security against every quantum attacker.

**Do not treat the current state as production release-approved.** An iOS
JavaScript/Hermes export succeeds, but dependency advisories and incomplete
native acceptance remain.

## Prioritized findings

1. **High: body-parser 2.3.0 compressed-body denial of service**
   (GHSA-27r3-jxmh-p828). API middleware uses express.json() and
   express.urlencoded() without disabling inflation. The scanner identifies
   2.4.0 as fixed. This affects availability, not an established break of MLS.
2. **Moderate, security-sensitive: ctutils**
   RUSTSEC-2026-0385 flags non-constant-time mask/comparison operations.
   The scan finds 0.4.2 and 0.4.3; the active native graph includes 0.4.2 via
   AES-GCM and provider dependencies. The advisory identifies 0.4.4 as fixed.
   Upgrade and rebuild both WASM and Apple libraries before release.
3. **Remaining dependency findings:** fast-uri 3.1.8 has four URI handling
   advisories (two moderate, two low); 3.1.9 is listed as fixed. Zod 3.25.76
   has a high-severity resource-exhaustion advisory; assess actual consumers
   and a compatible mitigation rather than blindly forcing a major upgrade.
4. **node-forge 1.4.0:** the high-severity version warning remains. A checked-in
   backport exists and the installed-consumer attack regressions pass.
   This is tested mitigation, not a clean upstream version scan.
5. **Expo alignment:** eight packages differ from expected patch versions:
   expo, expo-constants, expo-crypto, expo-dev-client, expo-linking,
   expo-location, expo-router and expo-splash-screen.
6. **Verification gaps:** the native import check cannot run without swiftc;
   the message tap-reader test harness fails to bundle router image assets.
   Refresh its mocks and expectations for the new reader/menu behavior.

## Scanner interpretation

- Dependency scanner: 0 critical, 3 high, 4 moderate, 2 low package/advisory
  records. Counts include separate ctutils versions.
- SAST: 1 high and 4 medium.
  - The high manifest path warning is not reproduced by inspection: the code
    uses a fixed ios/android path map and an own-property allowlist.
  - HMAC-SHA1 in TURN credentials implements coturn REST authentication;
    it is not the message signature/hash algorithm. Do not blindly replace it
    with an incompatible algorithm.
  - Two secret-pattern findings point to startup-test fixture locations;
    these are not proof of a production credential leak.
- Privacy/dataflow scanner: no findings. This is not proof of no data leakage.

## Checks and recent-change coverage

Fresh checks passed:
- TypeScript.
- 16 installed dependency-security regression tests.
- AES-GCM storage interoperability, tamper and wrong-key rejection.
- Password/one-time option handling.
- Panic PIN browser behavior and native source guards.
- Background transport source/configuration checks.
- Automatic Push orchestration and failure separation.
- Privacy adapter/revocation/deadline checks.
- Screen-capture adapter tests.
- iOS Expo export producing a Hermes bundle.

The immediately preceding core build passed 48 Rust tests including automatic
reading refusal for protected messages without consumption. WASM and Apple
ARM64 core libraries were rebuilt successfully then. Browser journeys confirmed
automatic ordinary reading, protected-message explicit opening, wrong-password
non-consumption, manual-reading restoration, and message menu actions. The
subsequent gesture adjustment and pull-to-refresh were typechecked, not
qualified on iPhone.

Zero-second mode deliberately exposes more plaintext while the conversation is
open. This is a display-policy change, not a weakening of the encryption cipher.
One-time/password-protected messages remain explicit-open. Native background,
capture and PIN revocation must be confirmed in a signed build.

## iOS readiness

The latest available Expo Launch record reports SUCCESS; it does not establish
that these latest source changes have been signed, linked or tested. Current
source config is 1.0.2, buildNumber 3, bundle ID app.cryptlink.com. Confirm
the actual next submission version/build against App Store Connect and the
publishing flow; do not assume this source number is available for reuse.

Next steps: remediate active advisories, align Expo packages, repair regression
harnesses, rebuild artifacts, then create a new signed TestFlight build. Test
both iPhones for pairing, all enabled carriers, automatic Push, 0/1–30 reading
modes, protected-message handling, gestures, clipboard, background/PIN and
capture protection. No publication was initiated by this review.
