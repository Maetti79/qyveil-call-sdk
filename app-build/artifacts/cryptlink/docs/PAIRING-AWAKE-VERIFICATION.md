# Pairing screen wake and PIN protection

Recorded 2026-10-20, 15:34 UTC.

**Status: PARTIAL — physical iPhone qualification remains blocked.**
No device session or build-linked report was available. Nothing was built,
uploaded, published, or installed during this verification. App code and the
PIN/background-lock policy were not changed.

## User-directed handoff

The user requested merging the changes into main before they publish again
and then test on the iPhone. The merge deliverable is therefore the existing
implementation plus workspace verification and this explicit record of the
remaining device checks, not completed physical qualification.

The user's earlier “Funktioniert” response did not specify a build or individual
observations and also selected “iPhone available, not yet tested.” It is not
counted as a pass for any physical row below. The subsequent clarification
form was cancelled. No device result is inferred from that cancellation.

## 1. Workspace evidence (not device evidence)

Executed successfully from the workspace root:

| Command | Result and scope |
| --- | --- |
| `node artifacts/cryptlink/scripts/test-pairing-awake.mjs` | PASS: actual hook with mocked navigation, AppState and keep-awake APIs. |
| `node artifacts/cryptlink/scripts/test-qr-pairing.mjs` | PASS: scan handler with real WASM, both pairing roles, invalid domain/id/signature rejection and bidirectional messages. Not camera or device evidence. |
| `node artifacts/cryptlink/scripts/app-lock-check.mjs` | PASS: PIN validation/verifiers, throttling, reading-lease invalidation and expiry. Not provider lifecycle or native vault evidence. |
| `pnpm --filter @workspace/cryptlink run typecheck` | PASS. |

These test files are invoked directly; the mobile package does not define
`test:pairing-awake`, `test:qr-pairing` or `test:app-lock` scripts.
An initial attempt through those nonexistent package scripts ran no tests;
it is not included as passing evidence.

The hook test covers disabled/ordinary screens, enabling/disabling pairing,
two simultaneous owners, removing one owner without releasing the other,
route blur/refocus, inactive/background/active transitions, unmount,
unsupported APIs, activation failure and late activation after backgrounding
or unmount. Its simulated enable/disable and blur transitions are not tests
of the actual navigation buttons or camera components.

Source inspection:

- `QrOnly` requests wake only when active with valid frames. Pausing QR
  animation does not disable wake; the code remains visible for scanning.
- `PairScanner` requests wake only when open and not disabled. Cancel,
  successful collection, invalid frames and camera mount errors close it.
  Non-active AppState events close it and invalidate pending permission and
  scan-result updates.
- Hook acquisition tags are separate per owner and acquisition. A stale
  activation only releases its own tag. Route blur releases the wake lease
  even if its component stays mounted.
- `AppLockProvider` is independent of the hook. Non-active state hides read
  content; background state calls the existing lock path, invalidates the
  unlock epoch and revokes PIN storage access. Children are replaced by the
  lock screen while locked. Unlock completion checks both the epoch and
  active state. Permission dialogs may be inactive without a background
  transition; this existing distinction was preserved.
- A manual iPhone lock is **not** proven by emitting mocked AppState events.
  Its actual lifecycle, privacy behavior and native vault revocation require
  physical evidence.

Source hashes for matching this verification to a later build:

| File | SHA-256 |
| --- | --- |
| `hooks/usePairingAwake.ts` | `1733ea5f25d34b74544a2e0319e2a3596fa236c740263fb821a7e1e35548f880` |
| `components/pairing/kit.tsx` | `8e81cef67d2bda7427a50090465e7c5a6eff828f2b4b2380b11d652a8bf03cdb` |
| `providers/AppLockProvider.tsx` | `6c28e97c6cd2208c0d573dad80000b942aece1700c93692ebc6a0df3d9f3df26` |
| `scripts/test-pairing-awake.mjs` | `a1032a4826c05e31c662a699849fed3b2e931486528450fc0b61951b65c5f680` |

## 2. Build evidence

**No new signed iOS build evidence.** The workspace configuration declares
version 1.0.2, iOS build number 2. This is configuration, not proof of a
successful build or of what is installed on any iPhone. No signed binary,
managed build log, TestFlight build identifier or source-to-build match was
available for the wake change.

The project's established route remains Replit-only. Official documentation
checked directly:

- https://docs.replit.com/build/mobile-upload-ios
- https://docs.replit.com/build/mobile-testflight

The documented managed route compiles and uploads to App Store Connect;
TestFlight distributes an uploaded build before a public App Store release.
It is not a demonstrated upload-free build-only interface. No launch,
upload, external build workflow or production publication was initiated.
If the installed signed build predates this hook, new device qualification
must wait for a separately authorized Replit-managed build containing it.
Expo Go or simulator success would not establish the signed app's native
PIN-storage protection.

## 3. Physical device evidence — all pending

Before testing, record date, iPhone model, iOS version, installed app
version/build, Replit build provenance/source match, Auto-Lock duration and
Low Power Mode. Use disposable test contacts/messages, not real secrets.
Do not record the PIN, keys, QR contents or encrypted message links.

For idle checks use a finite Auto-Lock duration, not "Never"; observe without
touching the screen for at least twice that duration. First confirm that an
ordinary non-pairing screen actually sleeps with those same settings.

| Scenario | Required observation | Physical result |
| --- | --- | --- |
| Ordinary screen baseline | Normal automatic sleep still occurs. | NOT RUN |
| Initiator QR display | Remains awake beyond baseline; no unsolicited PIN prompt while foregrounded. | NOT RUN |
| Responder QR display | Same behavior in the opposite pairing role. | NOT RUN |
| Paused multipart QR | Visible paused code remains awake; resume/previous/next still work. | NOT RUN |
| Scanner only | Camera remains usable and screen awake beyond baseline. | NOT RUN |
| Display and scanner together | Both active without interference; closing scanner leaves visible QR awake. | NOT RUN |
| Cancel/finish | Scanner stops, pairing ends as expected and normal sleep returns when no QR/scanner remains. | NOT RUN |
| Navigate away/back | Covered route no longer holds wake; returning reacquires only for visible pairing. | NOT RUN |
| Background from QR/scanner | No exposed protected content; returning requires the app PIN and no scan completes while locked. | NOT RUN |
| Manual side-button lock from QR/scanner | Device locks immediately despite wake prevention. After device unlock the app still requires its own PIN. | NOT RUN |
| Unlock recovery | Wrong PIN does not restore access; correct PIN restores access; explicit scanner reopening and QR pairing still work. | NOT RUN |
| Camera permission denied/granted | Clear error when denied; permission dialog does not strand wake/camera state; retry works. | NOT RUN |

Record actual observations and elapsed times per row, not a blanket "iPhone
test passed." Earlier user-reported interoperability passes do not establish
idle-screen prevention or manual-lock protection for this change.

## Completion gate

Per the user's updated scope, the merge handoff may complete with physical
checks deferred until their next publish. Device qualification itself remains
incomplete until the relevant signed build is identified and all physical rows
above have observations. Automated passing results cannot substitute for
these missing results. Keep any failures and their build provenance visible;
never bypass the app PIN, background lock or native vault to make a wake
test pass.
