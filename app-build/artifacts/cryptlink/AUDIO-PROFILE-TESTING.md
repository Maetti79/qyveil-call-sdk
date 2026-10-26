# Audio bandwidth comparison

## One preparatory iOS build

The new native audio module supports three selectable presets. The matching web
codec is rebuilt from the same C adapter. Select the same preset on both devices
before tapping **Play** or **Listen**. Profile controls are locked during a run.
Stop before switching profiles.

Once this iOS build is installed, switching between these presets needs no
further build. New codec features or presets outside this native catalog can
still require a native update.

| Preset | Frequency band | Frame bytes | Link bytes per packet | Audio frame | Gap |
|---|---|---:|---:|---:|---:|
| Full band | 600–10,000 Hz | 512 | 464 | 1.184 s | 0.250 s |
| Medium band | 600–6,000 Hz | 256 | 208 | 1.184 s | 0.250 s |
| Narrow band | 600–4,000 Hz | 256 | 208 | 2.123 s | 0.250 s |

All presets keep QPSK, the same error-correction rate and the existing message
encryption. Narrow band needs more symbols per frame to fit a protected codec
block. It is not simply a faster version of full band.

The original full-band format is unchanged. Older native builds can still use
full band, but the additional choices are disabled until the new build is
installed. No unsupported-profile fallback silently changes the selected band.

## Measurements

The transfer panel shows:

- Selected band and elapsed time, including preparation.
- Unique received packets and decoded duplicates.
- Expected duration of one complete playback loop, including gaps.
- Payload bytes per packet.
- Complete reception versus a stopped run.

The most recent send/receive summaries survive closing and reopening the audio
panel in the current app session. These summaries contain no message content,
ciphertext, contact identifiers or microphone recordings.

Duplicate count measures successfully decoded repeated packets. It is **not**
a count of lost packets or failed decoding attempts.

Use the same encrypted message for every comparison. Keep device positions,
distance and volume the same. Record total completion time, unique packets,
duplicates and whether the complete payload arrived. Compare web → iPhone
separately from iPhone → web and iPhone → iPhone. Digital PCM round trips do not
qualify acoustic throughput or signed native builds.

Transfers remain bounded to 128 frames and two minutes of audio per loop.
Choose a wider preset or another carrier if a payload exceeds these bounds.
The same payload needs more packets in a narrower band.

## Not yet automatic half-duplex

This profile update retains **Play (Loop)** and **Listen**. It does not implement
the proposed request → ready → numbered chunks → selective acknowledgements →
retransmission → return-receipt exchange.

That exchange requires its own control framing, speaker/microphone turn-taking,
timeouts, cancellation and replay handling. Receipts must bind a fresh transfer
and exact ciphertext; a transport receipt must not imply identity verification,
durable storage or message reading unless those conditions are actually checked.
The existing QR-verified pairing and MLS encryption must remain above the audio
transport.
