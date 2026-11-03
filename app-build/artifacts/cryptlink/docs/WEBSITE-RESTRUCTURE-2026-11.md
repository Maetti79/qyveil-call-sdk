# Website restructure — November 2026

Scope: website, docs and website tests only. No app crypto, wallet or product behaviour changed.

## Delivered
- Navigation: Home, How to & FAQ, Tech Center, Trust Center, Contact & Imprint. Canonical origin https://qyveil.com.
- How to & FAQ (`/how-to`): 53 anchored task topics (incl. Personal Notes) plus 10 FAQ entries, built from one shared facts object (history 100, Pull every 5 min, session expiry 2 min, offer TTL 300 s, one-time thresholds: text ≤ 15 s, images ≥ 1 s fully visible, audio ≥ 95 % / complete under 5 s, one-time files not reliable).
- Profile facts corrected: audio and message QR are available in Secure (audio toggle under Settings → Experimental); Paranoid blocks message QR; Rendezvous needs Experimental.
- Tech Center: ten anchored sections (`tc-1-architecture` … `tc-10-deps`); transport diagrams and an accessible HTML Pull → P2P flow under section 7; duplicate feature table removed (`#features` alias kept).
- Trust Center: nine anchored sections (`trust-status` … `trust-archive`). Register uses existing report paths, source baseline `153e815…` and configured builds, with the caveat that configured build ≠ signed build. All earlier sections are preserved verbatim inside the archive, labelled as original snapshots.
- Privacy: original passages regrouped under 13 categories; operator identity and legal text preserved.
- Contact: security reports point to the contact address; support points to the guide.

## Open (operator/legal facts only)
- Website hosting provider and server-log retention.
- Operator/location and log retention of the transport service, STUN and TURN; Stellar Horizon provider.
- Legal bases for push, signalling, STUN/TURN and wallet processing.
- Attribution of a signed TestFlight build to the reviewed 1.0.3 source baseline.
