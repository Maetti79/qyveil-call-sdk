# Project review — 2026-10-31

## Result

No new functional failure was demonstrated in the communication features
reported working by the user. This is not a complete security certification or
an Apple-signed release qualification. Wallet functionality remains a separate
native verification priority.

## User-reported device baseline

Pairing, messages, location, files, images, voice messages, audio/video calls,
password messages and one-time messages are working. Share, Push, QR code and
Phone-to-Phone transfer are also reported working. Exact installed builds and
a case-by-case device matrix were not supplied with this confirmation.

## Checks performed

- Workspace-wide TypeScript checks: passed.
- API production build: passed.
- Expo dependency compatibility check: passed.
- iOS production JavaScript/Hermes export: passed, including after dependency
  replacement. This is not a Swift/CocoaPods compile or signed iPhone build.
- 57 selected command-level regression checks: initially 54 passed; the three
  failures were corrected at the test boundary and passed individually.
- Dependency-security suite after the update: 33 tests passed.
- Frozen-lockfile installation: passed.
- Restarted Expo workflow and public mobile-web preview: starts and renders
  without a bundle/runtime error in the captured onboarding screen.
- Native wallet checks include host policy/serializer/authorization tests and
  mocked bridge/UI checks. macOS-only store tests explicitly remain unexecuted
  on this Linux host; these are not physical-device payment tests.

## Changes made

1. Replaced Expo's patched `node-forge 1.4.0` with official `1.4.2`, retained
   installed-consumer RSA forgery regressions, and added a zero-length GCM-tag
   rejection/valid AES-GCM round-trip regression. Removed the obsolete patch.
2. Repaired the map preview test's assumption that map cleanup must be the very
   first statement in `conceal`; it still requires cleanup inside that method.
3. Isolated the payment UI boundary in protected-reader tests without mocking
   away their actual read, consumption, lock or stale-completion assertions.
4. Made image-zoom test source paths independent of the working directory and
   supplied its typography platform dependency.

No communication behavior, cryptographic format, wallet spending permission,
pairing method or backend API was changed. No wallet funds were moved.

## Dependency findings still open

The fresh version-based scan decreased from 18 to 6 raw findings:
**0 critical, 1 high, 5 moderate, 0 low**.

| Package | Severity | Remaining qualification |
| --- | --- | --- |
| Zod 3.25.76 | High | Existing consumer input-bound mitigations pass. They do not establish that every possible Zod 3 consumer is safe, or remove the upstream version advisory. |
| glob 13.0.6 | Moderate | Cancellation/resource-consumption advisory; fixed release requires a major-version compatibility review. |
| minimatch 10.2.6 | Moderate | Pattern-amplification advisory; fixed release requires a major-version compatibility review. |
| deepmerge 4.3.1 | Moderate | Existing local backport and installed-consumer regressions pass; version-based warning remains. |
| crypto-bigint 0.5.5 | Moderate, counted twice | Same timing advisory in two Rust lockfiles. Keep the existing native-cryptography qualification open; this scan alone does not establish selected-ciphersuite or signed-binary exposure. |

The six raw results represent five distinct package/advisory pairs. Do not
silence warnings or force unrelated major upgrades merely to reduce the count.

The installer also reports an unmet `@react-native/metro-config` peer for
React Native's community CLI/worklets. Expo's own configured bundler and the
production iOS export work; this is a remaining compatibility warning, not an
observed app startup failure. Reassess if introducing the community CLI.

## Wallet release checks still required

- Apple SDK compilation and native runtime checks.
- Protected PIN, wrong PIN, cancel, panic/locked session and screen protection.
- Request and offer acceptance on both networks, with supported assets and
  appropriate trustlines; never approve a transfer automatically for testing.
- Single-use offer approval, expiration, peer/network switching and duplicate
  acceptance.
- Interruption before/after submission, pending-outcome reconciliation and
  receipt verification without duplicate spending.
- iPhone-to-iPhone interaction and presentation review.

Existing authorization for Mainnet development is unchanged. Test with explicit
user-controlled funding; this review did not submit any transaction.
