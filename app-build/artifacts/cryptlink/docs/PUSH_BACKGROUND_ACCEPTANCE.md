# Locked-iPhone transport acceptance record

Status: **NOT QUALIFIED — native source implemented; Apple compilation,
new signed build and device evidence pending.**
This is a test plan, not executed evidence or approval to publish.

## Latest available build diagnostics

The latest retrieved Replit-managed iOS build diagnostics report **FAILURE**
while compiling the app's generated `ExpoModulesProvider.swift`, before storing
or submitting an iOS build:

```text
internal import QyveilRatchetProbe
missing required module 'QyveilAudioCore'
```

The compiler SDK reported in those diagnostics is `iPhoneOS26.4.sdk`. The logs
do not establish which background-receiver source revision was included; do
not attribute successful compilation or native runtime evidence to this task.

The source fix makes the audio C import implementation-only. The private codec
module map is available when compiling the pod, but must not become a required
import for the separate app target. `scripts/test-native-module-import.mjs`
reproduces the failure using real host Swift module emission and a separate
consumer, then verifies the implementation-only fix. It does not run Apple
compilation, signing, APNs, WebRTC or a device.

**Next build action:** after these changes reach the main project, retry the
managed iOS build for TestFlight, inspect the new build logs, verify signed
entitlements, and execute the device matrix below. Do not authorize a public
App Store release as part of this task.

## Build gate

- The authenticated foreground client and native receiver sources are present.
  Verify their interoperability before enabling a background producer in a
  release. The native background path is receive-only: keep the sending peer's foreground
  transport running during these receiver tests.
- Preserve the existing bundle identifier. Obtain a new signed iOS build using
  the established managed build process; do not publish automatically.
- Verify the actual signed entitlement `aps-environment` and
  `UIBackgroundModes` containing `remote-notification`. TestFlight must use
  production APNs, not a hostname-derived environment.
- Keep provider credentials in server Secrets only. Record configuration
  presence, never values, APNs tokens or device identifiers.
- Verify native app-delegate subscription and native execution without React/JS.
  A JavaScript update or Expo Go is not a new native build.
- Record installed app version/build, source revision, signing environment,
  iOS version, test date and anonymous peer labels. All are currently
  **not recorded**; do not infer installed build metadata from source config.

## Required device scenarios

Every row is **NOT RUN**. Record observed outcome, sanitized evidence and
pass/fail per row after testing the new signed build.

| Scenario | Required observation |
| --- | --- |
| Unlocked, foreground | Verified peer transfers original ciphertext bytes; durable inbox commit precedes authenticated receipt. |
| Device locked after first unlock | Separate device-bound transport credentials work without app PIN or message-key access; received data remains ciphertext only. |
| Reboot before first unlock | Unavailable credentials/storage fail closed, no receipt is emitted; retry after first unlock is possible. |
| Background, React/JS inactive | Native authentication, signaling and data channel execute independently; no background import or Read. |
| OS runtime expiry | Short application deadline and OS expiry cancel sessions, finish each callback once and retain retryable durable state. No receipt for an uncommitted packet. |
| Force-quit | No guaranteed wake-up claim; queued outgoing work resumes after manual relaunch without falsely reporting delivery. |
| Missing/delayed/coalesced push | Delivery remains pending without a durable authenticated receipt; next eligible wake or launch retries safely. |
| Several contacts/origins pending | The authorized session named by the APNs hint is selected first, even behind two earlier contacts or on another configured origin. Unknown/disabled peers cannot claim the slot. |
| Wi-Fi/cellular switch and TURN | Exercise direct and relay paths; network failure preserves outgoing ciphertext for authenticated retry within a fresh bounded session. |
| Lost receipt after commit | Sender retries identical bytes; receiver deduplicates durably and acknowledges without a second logical message. |
| Crash before/after commit | No receipt before commit; committed packet survives relaunch. Import/removal crash recovery preserves duplicate handling and first receive time. |
| APNs token registration/rotation | Register native token and correct APNs environment; delayed failure for old token cannot invalidate replacement. |
| Opt-out while registration is in flight | Disable durably first; finish old subscription write before the disable retry, with no late old token replacing the final disabled subscription. Restart offline/online and verify the pending disable is retried. |
| Permission denied/provider failure | Report actual availability without simulating successful registration or message delivery. |
| Contact/device revocation | Cancel active work; reject stale sessions and late callbacks, including callbacks racing with retirement. |
| Full app data deletion | Invalidate installation generation and revoke transport registration; delete credentials and queued data. Late callbacks cannot recreate erased state. |
| Full/unavailable inbox | Reject receipt explicitly; never evict undelivered packets to make room silently. |
| Resume after app PIN entry | Import only authorized queued packets into protected storage; no automatic Read or plaintext display. |

## Evidence boundaries

For commit ordering, use injected failure points around native durable commit
and receipt emission, not just UI labels. For reset and revocation, pause an
in-flight receive, perform deletion, then release the callback and verify that
the queue remains empty. Test both sides of each race.

Retain only sanitized event ordering and pass/fail outcomes. Do not collect
messages, packet bodies, keys, PINs, push tokens, credential material or raw
signaling in evidence.

Apple controls background scheduling. Even passing device tests cannot
guarantee a wake-up, unlimited execution or delivery while force-quit. APNs
acceptance and server session completion are not message delivery receipts.

No new signed build was created, installed or tested in this workspace session.
Use the existing Replit-managed iOS build/TestFlight process after the task
changes reach the main project; do not publish automatically or use Expo Go as
evidence of these native modules. Do not change the established bundle ID.

When testing deletion offline, distinguish local deletion from remote provider
revocation. The native code attempts device revocation within a six-second
window and then deletes local credentials regardless of network success.
Unconfirmed remote revocation is not a passing online-revocation result.
