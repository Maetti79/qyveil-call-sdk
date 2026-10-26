# Automatic reading

The saved display time accepts **0–30**:

- **0:** automatically open ordinary messages while the conversation is focused.
  Multiple cards can remain readable without a timer.
- **1–30:** explicit tap, one visible message, that many seconds.
- One-time, password-protected and key-renewal/control messages always need a
  tap. At 0, explicitly opened protected messages use a 15-second window.

The core's `Read` request with `automatic: true` returns `tap_required` for
protected messages before persisting any ratchet advancement or consumption.
This applies both to incoming packets and outgoing archives. It never prompts
for passwords or returns protected plaintext in automatic mode.

Native support requires `automaticReadingVersion` and `parallelReadingVersion`.
Older iPhone builds cannot select 0; there is no browser-renderer fallback.
Parallel native view grants are single-use and expire after ten seconds.
Continuous display still checks native foreground, scene, capture and window
conditions. Global hide/lock revokes every grant and display; individual hiding
does not affect other cards. No storage or cryptographic-key migration occurs.

Browser mode is for development and clears visible text on blur, document
hiding, navigation and global hide. JavaScript strings cannot be guaranteed
forensically erased.

Verification: core regression tests cover automatic ordinary reads and
non-consuming refusal for password/one-time combinations. Browser functional
tests supplement these. Swift compilation/linking, screenshot prevention,
recording protection and background/PIN behavior still need acceptance on a
new signed iPhone build; web or Rust tests are not evidence of these properties.
