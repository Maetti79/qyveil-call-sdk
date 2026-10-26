# Per-message options

Options default off and can be combined independently. They do not replace
pairing, identity verification, the hybrid post-quantum MLS channel, the app PIN
or device-bound local encryption.

## Additional password

Passwords are exact, case-sensitive, unnormalised strings of 8–20 Unicode scalar
values. Spaces are preserved. Long, random passwords are recommended; common
eight-character passwords are not strong protection against offline guesses.

For each protected message, a fresh random 128-bit salt and Argon2id v1.3 derive
a 256-bit key (64 MiB, three passes, one lane). Existing AES-256-GCM encrypts the
message text with a fresh nonce. Associated data binds the protocol domain,
connection, message ID, transcript, sender, recipient, metadata and one-time flag.
This protected content and policy travel **inside** the existing authenticated
MLS message, unchanged across QR, audio, sharing and phone-to-phone carriers.

The password is not transmitted or persisted. Sender archive content remains
password-encrypted. Retry fingerprints do not contain a fast password verifier;
a protected retry must successfully open the original protected archive.
The message password is unrelated to the normal or Panic PIN.

## One-time viewing

A correct Read atomically advances the MLS state, removes pending ciphertext and
retains replay tombstones **before** returning plaintext for one display.
No recipient plaintext archive is created. A repeated Read or re-import of that
packet fails. Wrong or missing passwords do not consume it or advance the ratchet.

The trusted app displays it for up to 15 seconds, or until hidden/backgrounded.
Copy and Share are unavailable during one-time viewing. A crash after durable
consumption can lose the viewing opportunity. A sender opening their own
one-time archive also consumes that local archive and removes its resend entry;
this does not remotely consume the recipient's view.

One-time viewing is enforced by the trusted receiver and its durable state,
not a guarantee against modified clients, copied keys/state, external cameras,
or forensic flash recovery. Browser development storage lacks the iPhone's
device-bound anti-rollback protections. Previously exported copies and copies
on other devices cannot be remotely erased.

## Compatibility and release

New message payloads use version 4 and half the previous padding:
128–639 random bytes, represented as 256–1,278 hexadecimal characters.
Key-renewal acknowledgements use 256 padding characters. The reader also accepts
version-3 payloads with their original 512–2,558-character bounds.
The MLS channel, pairing and outer transport envelope are unchanged.
Older receiver builds reject the new payload version consistently; update both
devices before sending the smaller format. This avoids intermittent mixed-build
failures depending on whether a random padding length meets the old minimum.
The trade-off is less concealment of plaintext length, not weaker signatures
or encryption. Total packet size is not halved.

The authenticated options object is versioned and rejects unknown fields.
Older strict receivers reject protected messages instead of ignoring policy.
Ordinary messages remain readable. Both devices need updated builds for these
features; native configuration is gated by a dedicated capability marker.

Host core tests and browser tests do not establish signed iPhone acceptance.
Verify password retry/cancel, interruption after one-time consumption, native
secure-view behavior and subsequent messaging in a new signed iOS build.
