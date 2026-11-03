# Scheduled ciphertext sender acceptance

## Status and scope

Apple SDK compilation and signed-device results must be recorded for the exact
source snapshot under test. Host TypeScript tests, bridge fixtures, source
assertions and Swift syntax parsing are not Apple linking or background evidence.
Do not mark device scenarios passed without observing both iPhones.

The native sender supports bounded plain MLS text ciphertext only. Image, file
and voice wrappers stay whole and fall back to unlocked foreground sending.
No PIN, message password, MLS decryption key or fresh MLS Send belongs in the
background sender. The process-local authorization expires after six hours,
including device sleep, and is absent after process restart.

`BGAppRefreshTask` is best effort. The chosen time is the earliest permitted
dispatch, not an exact alarm. A local reminder is not delivery evidence.

## Build evidence

- Record source inventory hash, Apple workflow URL, Xcode/iOS SDK versions and
  result bundle. Compile the consuming Release app, not only the Swift pod.
- Record signed build identity and iOS version for both physical iPhones.
- Confirm the installed app contains the scheduled sender bridge and permitted
  background task identifier, with Background App Refresh enabled for tests.
- Never attach PINs, plaintext, passwords, credentials, raw routing documents,
  message keys or device identifiers to a test report.

## Two-iPhone scenarios

Use synthetic messages and paired contacts with mutual Push consent. Observe
the receiver's durable inbox, not just a push-provider or signaling response.
Record actual timing; an OS decision not to run is inconclusive, not proof that
the sender ran and failed.

1. **Text and earliest dispatch:** schedule plain text, lock the sender, and
   exercise an actual background window. Nothing may leave before the selected
   time. Only a matching authenticated `stored` receipt marks delivery.
2. **Attachment fallback:** schedule an image, file and voice message. Each
   remains foreground-only, with the unlocked/open-app explanation. Reopen and
   unlock after it is due; receive and open each complete attachment on the peer.
   There must be no early metadata-only delivery or attachment-free receipt.
3. **Cancellation:** cancel a waiting message before dispatch and restart the
   app. No later unlock/background window may reactivate it. Cancellation after
   native release must be rejected visibly, never described as a recall.
4. **Foreground handover:** open and unlock while the native transfer request
   is pending, while the channel opens, and immediately after a receipt. The old
   native worker must stop; late callbacks must not send or recreate a removed
   row. A stored receipt must survive reconciliation without becoming queued.
5. **Revocation:** while negotiation or sending is in progress, disable
   background authorization, select Paranoid, disable contact Push, remove the
   contact, and reset transport in separate runs. The old worker must stop;
   late responses must not revive it under a new contact guard.
6. **Lost receipt and duplicates:** interrupt the return path after the receiver
   durably stores ciphertext. Retry after reconnect/foreground handover. Verify
   identical ciphertext identity, one received message, no new MLS Send and a
   valid acknowledgement for the retry. Mismatched receipt IDs/challenges must
   not mark delivery.
7. **Six-hour boundary:** grant access by unlocking, then exercise background
   work just before and after expiry. Include sleep through the boundary and a
   wall-clock change. After expiry, even late channel/receipt callbacks must be
   rejected; a fresh successful unlock can authorize later attempts.
8. **Process restart:** terminate after staging and separately after release.
   Relaunch without unlocking and exercise background events. Neither case may
   inherit authorization. Unlock and verify recovery uses the existing
   ciphertext without re-encrypting or losing the cancellation/receipt state.
9. **OS expiration and unavailable networking:** expire the task during
   negotiation and transfer. Repeat without connectivity, with background
   refresh disabled and with no granted OS background time. Keep ciphertext for
   a later authorized attempt; do not claim an alarm, sending or delivery.
10. **Storage failure:** exercise staging/release/receipt persistence failures.
    Do not acknowledge non-durable storage, discard committed ciphertext or
    silently create another encrypted message to recover.

## Report

For every scenario record the signed build, scenario, observed timing, expected
and actual behavior, and pass/fail/inconclusive outcome. Keep the Apple build
result separate from device execution results. All scenarios remain unverified
until this evidence exists.
