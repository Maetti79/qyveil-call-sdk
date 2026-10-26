# Qyveil — physical-iPhone privacy acceptance

Status: **the privacy cases below have no build-linked physical-iPhone evidence
recorded here; native build/compilation not verified here.**
This is a release gate, not a record of passed device tests or an independent audit.
Earlier user-reported iPhone/interoperability successes remain user reports with
undocumented build attribution. Do not retroactively assign them to Build 3 (or
any other build), or infer privacy acceptance from messaging success.

## Build and evidence

- [ ] Obtain explicit approval to build/distribute a **new Replit-built TestFlight
  release** including the local cryptlink-guard module. Do not publish automatically.
  Workspace edits, web preview and an already installed TestFlight binary are not
  native validation.
- [ ] Confirm the iOS build compiles and autolinks both CryptLinkGuard and
  CryptLinkPrivacy. Install the new binary from TestFlight on a physical iPhone.
- [ ] Use the local [device/build/scenario evidence template](TESTFLIGHT-EVIDENCE-TEMPLATE.md).
  In Qyveil → Settings → Installed app, read app version and native build number
  from the installed binary and compare them with TestFlight. Never use app.json,
  package.json or the workspace as installation evidence. Missing values remain
  unknown; browser/Expo Go results are not native acceptance.
- [ ] Record version/build for each peer, generic device model, iOS version,
  local tester alias/date, result and observed timing for every case. Use only
  disposable synthetic test data. Never record or export PINs (even test PINs),
  messages, keys, full links, QR payloads or device identifiers. No tracking.
- [ ] Upgrade over the previous build with disposable existing app/connection PINs,
  contacts, received ciphertext messages and legacy local messages. Confirm all
  remain readable after the same PINs; shared links still import; repeated reads
  and local delete still work. Do not reinstall as a substitute for upgrade testing.

## Reading deadlines

For **each of 1, 15 and 30 seconds**, test outgoing messages, newly received
transport ciphertext and existing locally encrypted messages.

- [ ] Open: native text appears; only one message is visible. Expiry clears text
  and accessibility content without a tap. It never reappears automatically.
- [ ] Repeat on long messages while continuously scrolling/holding a touch.
  The deadline must not wait for scrolling to finish.
- [ ] Change the configured duration, then open again; new reads use that value.
  Changing settings must not extend an existing display.
- [ ] Tap hide and reopen rapidly; switch messages, connections and screens during
  a pending read; delete a visible message and cancel deletion. No stale completion
  reveals the previous message, or text from the wrong message.
- [ ] With a separate instrumented native QA build, stall **only JavaScript**
  beyond the selected deadline (not the UIKit main thread). Verify native text
  disappears on time, then remains hidden after JS resumes. Do not ship the stall
  harness. The TestFlight cases above must also pass without instrumentation.
- [ ] Change wall-clock time forward/backward; native visibility never extends.

## Interruption, switching and screen lock

Run each once during pending opening, once with visible text, and once close to
expiry; repeat rapid transitions at least ten times.

- [ ] Open the app switcher slowly, then quickly. Inspect Qyveil's snapshot:
  opaque cover, no readable message. Return: old text does not reappear.
- [ ] Go Home, switch to another app, then return before and after expiry.
  Backgrounding requires the existing app PIN again; protected connections
  require their existing connection PIN again.
- [ ] Open Control Center and Notification Center. Receive/decline/answer a phone
  or FaceTime call and dismiss a system permission/authentication prompt.
  Inactive text is concealed and cannot return from a late read completion.
- [ ] Lock with the side button, wait past expiry, unlock; repeat with auto-lock.
  No message on the lock screen, switcher snapshot or first resumed frame.
- [ ] Terminate while hidden/visible and relaunch. No plaintext restoration.
- [ ] Open an encrypted deep link while locked/backgrounded: the existing PIN
  gates remain effective and there is no automatic plaintext reveal.

## Recording and mirroring

- [ ] Start iOS screen recording before opening Qyveil: reads are blocked/the app
  is covered. Stop capture: the old message stays hidden; explicitly reopen.
- [ ] Start recording while text is visible, including near expiry. The native
  view clears on capture notification. Inspect saved frames and document any
  transition leakage; do not assume zero leakage from a hidden live view.
- [ ] Repeat for AirPlay mirroring and wired QuickTime capture where available;
  connect/disconnect while opening and while visible. Record unavailable setups
  as **not tested**, not passed.
- [ ] Take an ordinary hardware-button screenshot while reading. Document the
  result without asserting screenshot prevention. This stage cannot guarantee it.

## Failures and boundaries

- [ ] In an old binary/Expo Go without CryptLinkPrivacy, opening fails visibly;
  there is no React-rendered native plaintext fallback and no data reset.
- [ ] In an instrumented QA build, force native initialization, prepare, show and
  hide failures. No alternate message rendering occurs; failed reads give an
  error; after a hide bridge failure, later reads stay blocked for that session.
- [ ] Verify VoiceOver cannot read concealed/expired message text.
- [ ] Browser preview still supports synthetic PINs, imports and timed reads, and
  clearly states it lacks native capture/app-switching protection.
- [ ] Android is **not accepted by this iPhone checklist**: current-reader native
  support is absent and reads must fail explicitly, not use browser behavior.

## Sign-off

Do not claim native verification until the new TestFlight binary and physical
cases have recorded results. Any visible stale text, snapshot leakage, deadline
extension, bypass or unexplained native failure blocks privacy sign-off.
Face ID/key migration, forward secrecy and protocol replacement are separate
work; this checklist does not certify them.