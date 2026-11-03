# Refreshed interface — iPhone acceptance

## Merge preparation, not device approval

On 27 October 2026 the user requested merging into main first so that a build
can be prepared. This handoff documents the pending acceptance checks; it does
not certify the original physical-device verification as complete. No device
results or evidence files were supplied. No app code, crypto, PIN policy,
privacy gates or build version was changed for this handoff.

No app was published or native build produced by this handoff. Install a rebuilt
signed app containing the refreshed interface before collecting results.

## Evidence separation

- Earlier checks reported in the task assignment: app typechecking, focused
  privacy/media/call-control checks, and an isolated browser pass at 390×844
  and 320×740. These were not rerun for this documentation-only handoff.
- Those browser checks do not qualify native keyboard behavior, Dynamic Type,
  UIKit-protected content, or active audio/video call layouts.
- Physical-device results for this refreshed interface: **NOT RUN / not supplied**.
  Earlier general messaging or call successes do not qualify this interface.
- Installed version/build, exact iOS version, and test date for both phones:
  **UNRECORDED**. Do not infer installed versions from workspace configuration.

## Required matrix

Run every scenario below in each column, in German and English. Record the
exact text-size setting, including the chosen larger accessibility category;
browser zoom or resizing is not Dynamic Type.

| Scenario | iPhone 15 normal | iPhone 15 accessibility text | iPhone 17 normal | iPhone 17 accessibility text |
| --- | --- | --- | --- | --- |
| PIN setup and unlock | NOT RUN | NOT RUN | NOT RUN | NOT RUN |
| Contacts and pairing | NOT RUN | NOT RUN | NOT RUN | NOT RUN |
| Fixed composer with native keyboard | NOT RUN | NOT RUN | NOT RUN | NOT RUN |
| Outgoing and incoming media cards | NOT RUN | NOT RUN | NOT RUN | NOT RUN |
| Image and audio modals | NOT RUN | NOT RUN | NOT RUN | NOT RUN |
| Audio and video call controls | NOT RUN | NOT RUN | NOT RUN | NOT RUN |

### PIN, contacts, pairing and composer

1. Use test data and a test profile for setup; do not reset a real profile merely
   to test PIN creation. Exercise setup, confirmation, unlock and validation
   errors with the unchanged eight-digit PIN policy.
2. Open contacts and the pairing wizard. Check long contact names, instructions,
   errors and security warnings. Primary, Back, Cancel and Close actions must
   remain visible or reachable by scrolling without clipping.
3. In a conversation, focus the composer and open the native keyboard. Type a
   multiline draft and scroll message history independently. Verify the fixed
   composer, send action and input remain usable above the keyboard, including
   after dismissing and reopening it.
4. No security warning may be truncated or hidden behind a fixed control.

### Media and calls

1. Exchange test images and voice messages in both directions. Verify card text,
   protection notices, and existing actions remain readable and reachable.
2. Open image and audio modals. Check image viewing, playback/recording controls
   where applicable, and Close with both text settings and safe-area insets.
3. With two phones, exercise incoming and outgoing audio and video calls. Check
   Accept, Reject, microphone, video and End controls wherever available in the
   current flow. Repeat with each phone in both roles.
4. Keep each foreground modal/call open beyond the configured automatic-lock
   interval. No automatic PIN screen should interrupt it. Do not disable
   manual locking, capture protection, protected-key requirements or existing
   privacy gates to obtain a pass.
5. Native protected-content readability must be observed on the device, not
   inferred solely from a screenshot. Interrupted protected-attachment viewing
   is covered by the separate existing acceptance task, not this layout check.

## Result record

For each scenario, record generic model, installed app version/build, exact iOS
version, date, language, text-size setting, expected/observed behavior, PASS/FAIL
or NOT RUN, and tester attribution. Distinguish user-reported observations from
independently observed results. For calls record both peers' build information.

Only use test content in screenshots or notes. Never collect PINs, passwords,
keys, private messages, device identifiers or credentials. A failed check needs
reproduction steps and a fix followed by focused device confirmation; missing
evidence stays NOT RUN rather than PASS.

Relevant implementation: `components/ui.tsx`, `components/LockScreen.tsx`,
`components/RatchetScreen.tsx`, `components/ConversationDock.tsx` and
`components/LiveCallHost.tsx`.
