# Qyveil Style Guide (compact)

## Reference analysis (14 user images, inspiration only)
Common language: near-black canvas, one quiet green brand wordmark, monospace display voice, thin 1–1.5pt outlines instead of fills, generous round touch targets, blue = the other person / incoming, green = me / own action, very little copy per screen (one title, one short line, one primary action).

Attachment and call screens repeat the same rule. Photos, files, voice notes and locations sit inside the direction-coloured outline: green for your own, blue for the other person's. The audio-call screen shows "You" in green and the other person in blue, which matches the existing local/remote `AudioLevelMeter` tones.

## Tokens (`constants/colors.ts`)
- Canvas `background #020402`, card `#0A0E0B`, secondary `#131A14`, border `#1E2A1F`.
- Send / own (green): `primary #5BFF45`, `sendSurface #071509`, `sendBorder #2F7A27`.
- Receive / incoming (blue): `receive #6CB6FF`, `receiveSurface`, `receiveBorder #2B5384`.
- Destructive: `destructive #FFB3A9` on `dangerSurface`.
- `tokens.space` 4/8/12/16/22/32 · `tokens.radius` 10/14/18/pill · `tokens.touch` min 44, button 56, round 68 · `tokens.icon` 18/22/26.

## Type
- Shared source: `constants/typography.ts`; `AppText` and raw inputs reuse these
  four existing roles. Do not add screen-specific font sizes or text colours.
  Settings use the same sizes, with their existing system-font presentation.
- Display (titles, labels, wordmark): monospace, 28/16pt.
- Body, small text, inputs and **all message plaintext**: native system font (16/13/17pt). Never monospace for message bodies.
- In React Native views the existing body role is 16pt; the 17pt figure above
  refers to native protected UIKit text. This pass does not change that boundary.
- Existing tiny lettering inside file icons and waveform controls is artwork,
  not an additional text role. QR contrast and media dimming backdrops remain
  functional exceptions, not additional brand colours.

## Native accessibility qualification
The merge-preparation scope and pending physical-device checks are recorded in
[iPhone interface acceptance](IPHONE-INTERFACE-ACCEPTANCE.md).
The earlier browser checks are not evidence of native Dynamic Type, keyboard,
UIKit protection or active-call usability.

## Hierarchy & components (`components/ui.tsx`)
- Header: logo + green title, 56pt row, icons 22pt in 44pt targets.
- `Action`: 56pt min height, 16pt radius; disabled 38% opacity, busy shows spinner and sets `accessibilityState.busy`.
- `Card`: 18pt radius, 1pt outline; `tone="send"` green outline, `tone="receive"` blue outline. Message cards default to send tone; incoming pass `receive`.
- Contacts: 68pt rows, 44pt blue initials avatar, chevron; add stays the existing green add-circle (now 56pt).
- Call: 68pt round controls on a rounded dark tray; green accept, red end, blue video.
- Lock: centred logo + outlined lock circle; existing 8-digit PIN field unchanged.

## Copy
One title + one line. Keep critical errors, permission explanations and destructive/security warnings verbatim; DE/EN always.

## Deliberately NOT copied
Verified badges, "personally verified" labels, delivery ticks, read receipts, map tiles, fabricated file thumbnails, contact search, 6-dot PIN pad, Face ID, app-lock disable toggle, invented settings toggles, photo imagery, any screenshot assets.

## Media presentation
- Closed message cards are generic: no media-type icons, filenames, thumbnails,
  waveforms or durations before the existing opening/password policy permits display.
- Open images use rounded, aspect-fitting previews and the existing zoom modal.
  Images and voice messages never show filenames; internal export names are unchanged.
- Open regular files show an icon derived from the actual extension/MIME, filename
  and size. Their menu-only export/privacy rules remain unchanged.
- Live-call panels display bounded, memory-only history of real reported levels,
  green for microphone and blue for received audio; unavailable/muted is explicit.
  This is level history, not recorded PCM.
- Voice playback reuses the real, on-demand waveform decoder, neutral unplayed
  bars and direction-coloured progress. No autoplay, persistent peaks or additional
  decrypted media files; existing consumption and revocation rules still apply.
