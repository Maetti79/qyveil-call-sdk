# Native CallKit / PushKit implementation — 28 October 2026

## Status

**Ring reception and the PIN-gated handoff are implemented in source, not yet
qualified in a new Apple build or on signed iPhones. The whole CallKit TODO
is not complete. Established calls still end on background entry/device lock.**

Audio and video retain the same Qyveil screen, MLS exporter, transcript-bound
mutual key confirmation and qualified directional AES-GCM frame cryptors.
The system call screen comes from Apple. No second pairing, media cipher,
unprotected WebRTC fallback or background-accessible vault copy was introduced.
The qualified WebRTC binary is unchanged; a new full app build is necessary.

## Incoming-call flow

1. A PIN-unlocked sender requests a short-lived ring for a mutually permitted
   contact. Existing live authenticated links can instead carry the offer directly.
2. A separate PushKit token receives a VoIP hint: random 128-bit call ID,
   requested mode, transfer session and expiry. No name, SDP, message or key.
3. Native code immediately reports to CallKit, then validates service access
   using the existing device-bound transport credentials and local contact routing.
4. The user answers. If Qyveil is locked, its existing PIN screen must be opened
   and unlocked normally. A generic local notification can guide the user back
   to the app; automatic foregrounding is not assumed.
5. After PIN authorization, the existing controller accepts only an authenticated
   P2P offer bound to the same ID, session, mode and expiry. MLS peer identity
   checking and mutual key confirmation still precede media activation.
6. CallKit's answer action is fulfilled only after protected media connects.
   Its OS timeout ends the attempt; it never bypasses the PIN.

The background hint authenticates access to the transport service, **not the
peer's MLS identity**. Server compromise or push delivery is not media
authorization. No media/MLS keys are available before explicit PIN authorization.

## Implemented controls

- Native app-delegate subscriber, one CallKit provider and one current call.
- Separate PushKit token and normal-message APNs token; encrypted subscription
  storage, serialized updates, rotation and opt-out use the existing transport.
- Audio/video recipient switches also control native call registration.
- Signed call-create/status/end routes; reciprocal permissions are checked before
  revealing recipient availability. Recipient mode, quotas, rate limits,
  single-use IDs, expiry, revocation and concurrent busy calls are checked.
- Temporary PostgreSQL ring metadata; no call content or media keys.
- APNs topic suffix `.voip`, push type `voip`, priority 10, expiration 0.
  Normal messages keep their original token, topic and notification behavior.
- Every VoIP delivery is reported immediately; stale/invalid/busy deliveries
  are ended, never reused as silent background-message wakes.
- Caller and native receiver poll signed status while waiting. Decline,
  cancellation and expiry do not require another VoIP push.
- Live ring sessions suppress ordinary-message retry wakes, preventing the
  native message receiver from consuming the signaling session while PIN-locked.
- Native short-lived ID tombstones prevent late offers from re-ringing after
  cancellation or a process restart. At most 64 IDs, logical expiry at most
  150 seconds; no contact names or keys.
- No system Recents entries; generic “Qyveil” handle while locked.
- System answer/end/mute, in-app controls, reset/failure/timeout handling.
- Native media preparation requires matching accepted, authorized foreground
  CallKit state. JS cannot supply its own audio-ownership flags.
- CallKit activation/deactivation reaches the existing WebRTC audio device.
  Playout still requires installed frame protection and authenticated activation.
- Protected-data loss, background entry, screenshots/capture and audio-service
  reset stop authorized media. A ring without media can wait for PIN while locked.

## Verified here

- App and API TypeScript checks; backend build including the additive migration.
- 118 two-peer protocol/controller checks with **simulated** native media/CallKit,
  including both modes answered before PIN-gated initialization, stale actions,
  key-confirmation failures and late readiness after locking. Additional
  regression checks cover stale pending snapshots after native end, blocking a
  second call during PIN handoff, bounded pending-offer expiry, bridge failure
  and cleanup when a call-create reply is lost after server acceptance.
- Real isolated PostgreSQL: permission, participant isolation, single-use IDs,
  expiry, cancellation, revocation, concurrent busy calls and retry-wake exclusion.
- Mock APNs: separate VoIP token/topic, expiration 0, minimal payload, disabled
  modes and provider errors. No real Apple notification was sent by these tests.
- Automatic Push setup regression against temporary PostgreSQL and the built
  HTTP API; native call-control and app-privacy source/SDK guards.
- Swift frontend syntax parsing only: **not Apple type checking, linking,
  CallKit execution or proof of an installable signed build**.

## Remaining before completion/release

1. Compile/link the whole updated app with Apple SDK/CocoaPods.
2. Signed iPhone 15 ↔ iPhone 17 tests in both directions/modes: unlocked,
   background, PIN-locked, cold start and before first device unlock after reboot.
3. Verify actual system-answer → app/PIN transition and Apple's action deadline.
   If iOS does not provide enough time, fail closed and revise the UX, not keys.
4. Test decline, immediate cancellation, duplicates, late PIN, busy, disabled
   mode, rapid redial, Focus settings and network interruption.
5. Check audible sound, mute, speaker/earpiece/Bluetooth, one-sided video,
   camera switch, direct P2P and forced TURN. Push acceptance is not delivery.
6. Implement and qualify continuation of an already-authorized audio call in
   background with a separate transient-media lifecycle. The message vault must
   lock normally; the present implementation intentionally still stops media.
7. Confirm ordinary message Push, media attachments and capture protection
   have no regressions on signed devices.

## Test-build order

Publish the backend first; then install a new full native test build, not Expo Go
or a JS-only update. Open and unlock each phone once, enable ordinary Push and
the desired experimental call types, and let registration finish. The existing
APNs key is reused; no new provider credentials are requested by this change.

Apple reference:
https://developer.apple.com/documentation/pushkit/responding-to-voip-notifications-from-pushkit

## Implementation gap review — 28 October 2026

Corrected during the follow-up review:

- The pending PIN handoff now owns the single-call slot in JS as well as native
  CallKit. Opening another picker or starting another call cannot replace it.
- Native end/failure IDs are retained briefly in JS, so a queued stale snapshot
  cannot restore a call that already ended. Waiting for the authenticated offer
  also has its own expiry timer, independent of the media stage.
- Failed native pending-state queries disable call readiness; they are not
  interpreted as an empty, healthy call registry.
- Attempted remote rings are retired on HTTP failure too: APNs may have
  accepted the ring even when the sender loses the HTTP response. A late failed
  response after local cancellation triggers another best-effort retirement.
  Unreachable networks still rely on server/native expiry; instant remote
  cancellation cannot be guaranteed during an outage.
- Native validation retains and cancels its in-flight URL session and rechecks
  call identity/task cancellation after network suspension.
- Native decline/end signaling has a separate background-execution lease,
  an eight-second hard bound and generation-bound cleanup. The old ringing
  validation lease is no longer its only opportunity to reach the server.
- Delayed PushKit token callbacks cannot re-publish a token after local opt-out
  or for an app without the included native call SDK.

These fixes do not implement ongoing background media or demonstrate that the
actual iOS answer-action deadline allows the PIN transition. Those remain
explicit acceptance gaps, not passing results.
