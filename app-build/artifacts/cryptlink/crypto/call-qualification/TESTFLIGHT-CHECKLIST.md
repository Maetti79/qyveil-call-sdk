# Qyveil — combined iOS audio/video call test checklist

Prepared: 27 October 2026  
Purpose: one signed test build, two iPhones, one consolidated test pass.

## 1. Current evidence and scope

- [x] Full unsigned iOS compilation through GitHub succeeded — reported by the owner.
- [x] 47 live-call protocol/controller checks passed locally. Native media is simulated.
- [x] 41 SDK settings/runtime checks passed locally.
- [x] Call-media qualification-tool regression checks passed locally.
- [x] SDK/configuration build preflight passed locally.
- [x] App TypeScript check passed locally.
- [ ] A signed build containing these changes is installed on both test iPhones.
- [ ] Actual two-iPhone audio/video and network tests below have passed.

Expo Publish remains blocked; its support ticket is open. Successful GitHub
compilation does not resolve that blocker. Its unsigned app cannot be installed
directly on either iPhone. Do not mark device tests as passed based on compilation,
simulated media, an earlier SDK probe, or messaging tests.

The current call implementation uses Push to establish authenticated P2P
signaling, then a separate native WebRTC media connection with STUN/TURN.
It does **not** implement local-only Phone-to-Phone live calls, CallKit, or
locked-device ringing. Both apps must be open and unlocked for the call.
Recorded voice messages and acoustic audio transfer are different features.

## 2. Record the build and devices

Complete this once a signed build is available. Do not record PINs, keys,
APNs tokens, TURN credentials, SDP, or private message content.

| Field | Value |
|---|---|
| Test date / tester | |
| App version and native build number, phone A | |
| App version and native build number, phone B | |
| Source revision used for that signed build | |
| GitHub compile run used as supporting evidence | |
| Phone A model / iOS version | |
| Phone B model / iOS version | |
| Transport server release / environment | |
| Networks used: same Wi-Fi, different Wi-Fi, cellular | |
| Test audio accessory, if available | |

Use `PASS`, `FAIL`, `BLOCKED`, or `NOT RUN` for each result below.
Every empty result means **NOT RUN**, not passed. Record A→B and B→A separately
where requested. A blocked test needs a reason and remains an outstanding check.

## 3. Preparation

- [ ] Both phones have the intended signed build, confirmed in Settings.
- [ ] Existing pairing is verified; a short encrypted text works in both directions.
- [ ] Push is enabled and registration succeeds on both phones.
- [ ] The contact is ready for Push/P2P on both phones.
- [ ] Both apps are open and unlocked before the first call.
- [ ] Audio and video calling are enabled on both phones in experimental P2P settings.
- [ ] The configured app PIN timeout is recorded for the interruption test.
- [ ] No production data is deleted or settings silently reset for these tests.

Initially use two phones in different rooms or headphones to avoid acoustic
feedback. First test audio, then video, then negative and network cases.

## 4. Main call flows

Open the paired contact's conversation and use its audio/video call control.

| ID | Steps | Expected result | Result / notes |
|---|---|---|---|
| C01 | Start audio A→B. Accept on B. Speak alternately and simultaneously for at least 60 seconds. Repeat B→A. | Correct contact receives the offer; both hear each other; call becomes active without a PIN interruption. | 2026-10-27 device test: audio calls with sound PASS, iPhone to iPhone. Duration, both caller directions and PIN-timeout coverage not specified. |
| C02 | Start video A→B, then B→A; keep each active for at least 60 seconds. | Both see live remote video and hear audio; local preview is distinct from remote video; no frozen startup state. | 2026-10-27 device test: video calls with sound PASS, iPhone to iPhone. Duration and both caller directions not specified in this confirmation. |
| C03 | Reject an incoming offer, then immediately start another call. Repeat both directions. | Caller sees a rejection; no media starts; next call can connect normally. | |
| C04 | Cancel while ringing, then call again. Repeat both directions. | Both leave the cancelled call; no microphone/camera remains active; next call works. | |
| C05 | Hang up an active call on each phone in turn. | Both calls end, remote rendering stops, and iOS microphone/camera indicators turn off after teardown. | |
| C06 | Leave an offer unanswered until its timeout, then retry. | Offer expires without starting media; no endless ringing; retry works. | |
| C07 | Start calls from both phones at approximately the same time. | No crossed media or second active session; busy/rejection/error or a safely established single call; clean retry possible. | |

## 5. Controls and usability

| ID | Steps | Expected result | Result / notes |
|---|---|---|---|
| U01 | During audio and video, mute/unmute each phone. | Other phone stops/starts hearing that microphone; the control state matches actual behavior. | 2026-10-27: audible audio/video calls confirmed after playout correction. Mute/unmute behavior not separately confirmed. |
| U02 | Toggle receiver/speaker during audio; repeat speaker control during video. | Audio route changes without losing protection or starting another call. Audio initially uses the system route; video requests speaker output. | No app crash and subsequently audible calls confirmed. Individual receiver/speaker toggle results remain unconfirmed. |
| U03 | Connect/disconnect a headset or Bluetooth audio accessory, if available. | Route is usable, no unintended persistent microphone use; failures end safely. A missing accessory means NOT RUN. | |
| U04 | Turn each camera off/on and switch front/back cameras. | Remote video stops/resumes correctly; audio continues; camera state and indicator agree. | Follow-up report: camera switching OK, no app crash. Other camera cases and audio continuity are not established by that result. |
| U05 | Stay in an active call beyond the configured app PIN timeout. | No automatic PIN screen interrupts the foreground call. This is different from manually locking the phone. | |
| U06 | Inspect the full-screen call view in German and English, including large text. | Qyveil logo/name, contact, status, controls and hangup remain legible and reachable; errors use the selected language. | |
| U07 | End a call, then send an encrypted text and open an existing attachment. | Normal messaging, playback/viewing and contact navigation still work. | |
| U08 | Open the contact's call screen and wait, then cancel. Repeat and explicitly choose audio or video with audio. | No outgoing call, permission prompt, camera or microphone until type selection. Cancel sends nothing. Only enabled local call types can be chosen. | |
| U09 | During audio and video calls, speak on each phone in turn and mute/unmute. Inspect both live level indicators and optional audio diagnostics. | Local meter follows microphone level and shows muted when muted; remote meter follows received audio. Unknown readings are not replaced by animated fake levels. No audio content is recorded or exported. | |
| U10 | Open audio diagnostics after protected activation, then toggle speaker and end/restart the call. | Actual ADM playback reports running; both directions are audible on the selected output. Failed playout startup ends the call safely rather than reporting working audio. An older native build reports status unavailable, not inferred success. | |

## 6. Receiver settings and permission failures

For disabled-receiver tests, keep the sender's matching switch enabled.
Reopen both apps after changing settings where needed.

| ID | Steps | Expected result | Result / notes |
|---|---|---|---|
| R01 | On a fresh disposable installation, inspect experimental calling before enabling it. | Audio and video are both off by default. Do not erase an existing test phone just for this check. | |
| R02 | Disable audio on B, call from A; repeat with video. Swap phones. | Caller gets a disabled-call-type error; receiver never starts that media. | |
| R03 | Keep video disabled but audio enabled, and make an audio call; repeat with the other media preference unchanged. | Enabling one type does not silently enable the other; valid audio calls remain possible. | |
| R04 | Disable the requested type while an incoming call is pending. | Offer is revoked; accepting it cannot start media. | |
| R05 | Change a call-type setting, restart the app, and inspect it. | Choice persists. An unrelated preference must not cancel a different active media type if it can be changed through an available test interface. Otherwise record that subcase as BLOCKED. | |
| R06 | Deny microphone permission, attempt a call, then restore permission in iOS Settings and retry. | Fixed user-facing error; no active call or stuck camera/microphone; retry succeeds after permission is restored. | |
| R07 | Deny camera permission and attempt video, then test audio and restore camera permission. | Video fails safely; audio-only calling does not require camera access; video retry works after permission restoration. | |
| R08 | Disable Push on one phone and try starting a call from the other. Restore it and retry. | No falsely active call; unavailable/not-enabled error or bounded timeout, depending on readiness propagation; recovery works. | |

## 7. Networks, interruption and privacy

Run N01–N04 for audio and video, reversing caller/receiver.

| ID | Steps | Expected result | Result / notes |
|---|---|---|---|
| N01 | Call with both phones on the same Wi-Fi. | Bidirectional media works. Success alone does not prove TURN use. | |
| N02 | Use Wi-Fi on one phone and cellular on the other. | Both directions work across different networks; failures are bounded and explained. | |
| N03 | Use independent cellular connections, where available. | Media works or a reproducible connectivity failure is recorded; no false connected state. | |
| N04 | In a controlled test environment, force relay-only ICE for both the signaling and media peers. Verify selected candidate pairs. | Both use relay candidates and audio/video work. No proof of a selected media relay pair means this test is NOT RUN, even if a call works. | |
| N05 | Switch Wi-Fi↔cellular during an active call. | Current implementation may end on ICE/signaling disconnection; it must not silently fall back to unprotected media or remain stuck. A fresh call reconnects. Seamless handover is not assumed. | |
| N06 | Disable networking, then restore it and start another call. | Active call ends safely within its connection/session limits; retry works without restarting the phone. | |
| P01 | Manually lock one phone during a call. | Call stops and protected content is hidden; unlocking does not silently resume the previous media session. | |
| P02 | Send either app to the background, then reopen it. | Foreground-only call stops; microphone/camera are released; a fresh call is required. | |
| P03 | Start a screen recording or screen share during a call. | Capture protection stops the call and hides protected content; no continued media after teardown. Also try starting a call while capture is already active. | |
| P04 | Take a screenshot during a call. | Privacy behavior and call teardown match the native guard. Inspect the actual saved image. Screenshot notification alone does not prove the image was prevented. | |
| P05 | Trigger an audio-session interruption, such as a normal phone call. | Qyveil stops media safely and does not restart capture automatically. | |
| P06 | Force-close the app during a call and reopen it. | No restored live call, automatic capture, or stale call controls; the peer eventually leaves the old call. | |

**Relay-test constraint:** there is currently no verified in-app “force TURN”
selector or selected-media-candidate diagnostic established by this checklist.
N04 requires a controlled test configuration and evidence; it must not be
claimed complete merely from TURN configuration or server reachability.

## 8. Security checks beyond manual UI testing

These require native/protocol instrumentation; a normal device test cannot
prove cryptographic properties by appearance alone.

- [ ] Verify the signed build contains the pinned, qualified SDK and the intended hybrid MLS engine.
- [ ] Confirm fresh per-call exporter context binds both identities, session, mode,
      nonces and SDP, with separate directional audio/video keys.
- [ ] Confirm actual on-device AES-256 frame protection on sent and received media.
- [ ] Inject missing, wrong and modified keys/frames: media must not be delivered
      unprotected, and failures must remain fail-closed.
- [ ] Replay an expired offer and an old confirmation: no new active media session.
- [ ] Break authenticated signaling during active media: the call must terminate
      within the defined signaling/session lifetime.
- [ ] Check diagnostics contain no private keys, exporter material, credentials,
      raw SDP or message plaintext.
- [ ] Where a controlled test can revoke the active call-type preference,
      confirm revocation stops the matching call and no late callback revives it.

Local simulated/controller checks and the previously qualified SDK support this
review, but do not replace these checks in the complete signed application.
“Post-quantum secure calls verified” is not established by a successful compile.

## 9. Stop conditions and result record

Stop immediately and preserve a minimal, redacted failure record if:

- Media starts before acceptance or persists after hangup/background/lock.
- A disabled receiver type is bypassed.
- Wrong contact, stale call, or replayed signaling starts a session.
- Media proceeds without the required frame protection.
- Keys, credentials or private content appear in diagnostics.

For each failure record: test ID, version/build, device/iOS, direction, network,
exact steps, expected/actual result, time and a redacted screenshot/log if useful.
Do not include passwords, PINs, tokens, cryptographic material or private media.

### Summary to return after the signed test build

```text
Version/build:
Phone A / iOS:
Phone B / iOS:
Audio A→B / B→A:
Video A→B / B→A:
Controls and PIN timeout:
Disabled receiver / permissions:
Same Wi-Fi / Wi-Fi↔cellular / cellular:
Forced TURN signaling + media evidence:
Lock / background / capture / interruptions:
Messaging regression:
Security instrumentation checks:
Failed test IDs:
Blocked or untested IDs and reasons:
```

**Acceptance:** the checklist is prepared, not executed. Functional readiness
requires passing device tests with no unresolved safety failures. Relay coverage,
instrumented cryptographic evidence and independent assessment must retain
their own status; none follows automatically from functional success.
