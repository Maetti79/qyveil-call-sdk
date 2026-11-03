# Complete, unsigned Qyveil iOS compilation

This pipeline compiles the full app on an Apple runner. It does not sign, install,
submit, publish, or certify the app. An unsigned `.app` cannot be installed on an
iPhone. Actual two-device tests remain separate.

## Private source handoff

The existing private SDK repository can hold the mobile source under `app-build/`
without changing the SDK-only source or qualification workflow at its root.
The new workflow is manual-only and refuses to run in a public repository.
Never upload `.env` files, Apple certificates, device/test data, the workspace's
Git history, build caches, or the native SDK Vendor directory.

The QR qualification screen is an Expo Router route and is included in the
JavaScript bundle even without opening it. Its synthetic QR runtime is explicitly
included; unrelated MLS qualification fixtures and outputs remain excluded.
Run `python3 scripts/ios-build/test-export.py` before uploading a snapshot to
check that app alias imports are available in the exported source selection.
The workflow's source-verification step also runs these checks before installing
dependencies or compiling Rust and iOS sources.

1. Run the source exporter into a new root `generated-artifacts/` directory.
2. In the exported directory, resolve a separate pnpm lock with
   `pnpm install --lockfile-only --ignore-scripts`. The export permits Darwin
   optional packages that are deliberately pruned from the Linux workspace.
   Review the diff. Runtime dependency version changes are not required.
3. Generate `build-input-sha256.json` over the final exported files, excluding
   the inventory itself. Upload that complete snapshot to `app-build/` in the
   private repository.
4. Put the identical `scripts/ios-build/github-workflow.yml` contents at
   `.github/workflows/qyveil-ios-unsigned.yml` in the repository. Some GitHub App
   connections can upload source but not workflow files. If that permission is
   absent, the repository owner must create the workflow via GitHub's editor.
5. Open Actions → Compile complete Qyveil iOS app (unsigned) → Run workflow.
   This starts a macOS runner and may consume the account's Actions allowance.

## Native dependencies and scope

The call SDK comes from the exact existing private SDK artifact identified in
the workflow. It is authenticated with the workflow's own read-only GitHub token,
then checked by the existing candidate importer (bundle hash, input source
hashes, inventories, mandatory native test results). No external token or public
download is introduced.

That artifact has a retention deadline. If expired or missing, the build stops.
Do not fall back to an unqualified binary or disable SDK inclusion to make it
green. Requalify/archive an approved replacement and explicitly update its lock
and artifact reference. The durable private Replit archive is a separate backup,
not anonymously exposed to Actions.

Rust 1.99.1 builds device and simulator ARM64 static libraries from locked source,
retaining the local Cargo patches and AES target features. UniFFI bindings and
license/provenance files are regenerated on the Apple runner. This is new Apple
build evidence, not a copy of the prior cross-compile receipt.

The importer uses `--install --without-debug-symbols` for the separate pinned
build profile. It first verifies the entire original qualification bundle,
then omits only the six approved dSYM files and removes their XCFramework
Info.plist references. Runtime binaries, headers, licenses and qualification
evidence retain their exact original hashes. The full original inventory and
candidate pins are retained beside the reduced inventory. Both profiles are
verified strictly by CocoaPods; additional files and symlinks are rejected.
The original symbols remain in private App Storage for later crash analysis;
do not delete or publish the original qualification bundle.

Expo prebuild generates the native project from the existing static app.json.
The app deployment target is at least **iOS 16.4**, as required by Expo 57;
missing Podfile properties must not override that SDK default with iOS 16.0.
An explicitly higher deployment target is preserved. Individual custom pods
may declare a lower library minimum; they do not lower the app target.
CocoaPods checks the SDK inventory. Xcode builds Release for generic iOS with
code signing disabled, including the namespaced call SDK alongside message
WebRTC. Only the app ZIP, result bundle, logs and limited evidence are retained
privately for seven days, not the complete DerivedData directory.

## Qualification still needed

- Complete unsigned GitHub compilation succeeded, as reported by the owner.
  Signed installation and device qualification remain separate.
- Separate signed iPhone build and actual audio/video in both directions.
- Receiver settings, permissions, output routes, capture/lock/background and TURN.
- Local-only Phone-to-Phone live calls remain unavailable.

Do not treat an unsigned build as TestFlight delivery or post-quantum
certification. This pipeline does not address the Replit Publish service error.
Use the combined device checklist at
`artifacts/cryptlink/crypto/call-qualification/TESTFLIGHT-CHECKLIST.md` once a
signed build is available.
