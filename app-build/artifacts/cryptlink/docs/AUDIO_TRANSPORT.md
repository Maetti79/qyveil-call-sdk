# Audio transport

Qyveil embeds the unmodified portable C BulkPHY and FFT sources from Cyrinx
v2.0.0, commit `ddbd0ce4f78963403f96b0100eb49950b544aef8`.
Upstream: https://github.com/dweekly/cyrinx
Apache-2.0 and KISS FFT BSD-3-Clause notices are included in the native resource
bundle and the vendored source directory. This is an audible research PHY,
not a promise of a particular throughput or acoustic range.

## Profile and application behavior

Both platforms use the same C adapter: 48 kHz mono, 600–10,000 Hz including
the chirp, QPSK, rate-1/2 FEC, 2048-point FFT, 768-sample CP, 16 data symbols,
pilot spacing 8 and normalized peak 0.15. Conservative settings prioritize
robustness rather than upstream's headline benchmark rates.

Audio defaults off. In Settings it enables audio for messaging and pairing.
Play repeats until Stop, navigation, backgrounding or another audio operation.
Listen continues until a complete packet arrives or the user stops it.
Only Listen requests microphone permission. Microphone PCM is kept in a bounded
memory window, not recorded to disk or uploaded. Audio requires foreground use.

Binary QYA1 framing wraps the **unchanged** existing cryptlink packet. Frames
carry a channel discriminator, index/count, byte lengths and a whole-packet
SHA-256 digest. Limits: 32 KiB per packet, one assembly at a time, three-minute
assembly expiry, bounded PCM and one active audio operation. These checks
detect corruption and prevent mixing frames; they do not authenticate a sender.
CRC/hash success is not a delivery acknowledgement.

Messaging still uses the normal ciphertext import pipeline and explicit Read.
Pairing reuses staged transport receipt and the existing camera-only
cryptographic verification QR. Audio receipt never automatically creates a
trusted peer. QR verification remains mandatory when standalone QR transfer is
disabled. No Cyrinx encryption envelope or key agreement is used.

## Platforms and verification

- Browser: compiled C/WASM in a dedicated Worker, capture in an AudioWorklet,
  Web Audio loop playback. A secure context and microphone permission are
  required; an embedding iframe may additionally restrict microphone access.
- iOS: new QyveilAudio Expo module, AVAudioEngine and the same C sources.
  Uses the built-in 48 kHz microphone route; unsupported routes fail explicitly.
  Background, audio interruption and device-route changes stop the session.
- Older native installations show that an updated build is needed. They do not
  gain native audio from a JavaScript reload.

Build the browser codec with:

    nix-shell -p emscripten --run 'bash artifacts/cryptlink/scripts/build-audio-codec.sh'

Run this from the repository root. Emscripten is an on-demand development
compiler, not a permanent deployment dependency: its large Nix closure can
push the published image over the hosting size limit. Publishing uses the
checked-in `public/audio-codec/codec.mjs`, not a fresh C compilation.

Run the actual codec/framing tests with:

    node artifacts/cryptlink/scripts/test-audio.mjs

Digital PCM loopback (including offset/gain), corrupt packets, duplicate and
reordered frames, channel separation and silence are checked. Native Swift
compilation and physical acoustic tests have **not** been performed in this
Linux workspace. Before release, build/sign iOS and test iPhone↔iPhone and
browser↔iPhone with mic permission denied/allowed, loop/stop, app lock/background,
route changes, partial/repeated reception and both pairing verification stages.
Do not infer speaker-to-microphone acceptance from digital loopback tests.
