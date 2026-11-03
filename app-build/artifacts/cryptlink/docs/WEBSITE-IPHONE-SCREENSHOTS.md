# Website: original iPhone screenshots

Source: user upload `0_Archiv_2_1793653191165.zip` (filename only; the archive is
ignored in git and never deployed or linked). The archive holds **60** PNGs
(IMG_0512–IMG_0572, no IMG_0561; all 1206×2622) plus macOS `__MACOSX` metadata, which was
skipped. All 60 were extracted with `unzip -j 'IMG_*.PNG'` into the ignored
`generated-artifacts/iphone-originals-all/` and reviewed visually via contact sheets in
`generated-artifacts/sheets/` (ignored). The first review covered 17; the full table follows.

Published derivatives live in `server/assets/native-<theme>-<motif>-{600,900}.webp`
(600×1304 and 900×1957, aspect preserved, metadata stripped, ImageMagick WebP q72).
They are served only via the fixed allowlist in `server/website-images.js`
(`NATIVE_SCREENSHOTS`). No raw PNG is committed or served.

Screenshots document only the visible UI state on one test device. They are not
evidence of security properties, delivery, payment success, network or device
qualification. All show the English app interface.

| Source | SHA-256 (original PNG) | Theme | Motif | Status | Asset / notes |
|---|---|---|---|---|---|
| IMG_0512 | 5d45815daa05cf2301554021bf7a74a21a672463a742ddbe40c2659e91231785 | Sand | Lock screen “Welcome back.” | used | native-sand-login (pair with 0534) |
| IMG_0513 | 47e97b814d0fc0279ed4d40d9c5c399216f93b2be494ae0a432f85f90386deea | Sand | “Add someone” pairing methods | used | native-sand-pairing-methods (pair with Navy 0547) |
| IMG_0514 | f38cd4d8a15afb134667c33a8278a1cc89c689de3e7d8f6abe38003f24615062 | Sand | QR-Code Send/Receive chooser (no QR shown) | used | native-sand-pairing-qr (pair with Navy 0548) |
| IMG_0523 | da4187c55e7c0e0c075c354259fcf357e84feb50301355f8864337c096ab3335 | Sand | “You start” with a complete pairing QR packet | **excluded** | Contains a full, scannable pairing packet; never published, not even as thumbnail. |
| IMG_0527 | 9c5be7c88c38e1132911ea8fa6c88cd7edbfa329faa43f9d1a590e0027f38abc | Sand | Message options, all off | used | native-sand-options (Sand only; Navy counterpart 0537 excluded) |
| IMG_0528 | fa2d798f6ac1f66ffbc28ef3276310e1367df17432c384e9737b1a18f0f00e37 | Sand | Attachment menu | used | native-sand-attachments (pair with 0538) |
| IMG_0529 | 01557e432013774e497258b5c6fe0fe0f760ffcdcc8b6e8c5fa88ea5acd0ab9b | Sand | Payment chooser Request/Offer | used | native-sand-payment (pair with 0543); captions claim no network and no completed payment |
| IMG_0534 | 335e6a0e542b463b2119ea9db156b103a3271be243bf459a99c4e93d8451b01b | Navy | Lock screen | used | native-navy-login |
| IMG_0535 | 9b892896a657ff1006887751d9b995cb27e6bee63f025520917cb952d3d4f14f | Navy | Contacts: Personal notes + iPhone B (wallet tab not enabled) | used | native-navy-contacts (no Sand contacts-list original among all 60; Sand keeps the labelled app preview) |
| IMG_0537 | 4458af075397e77fe3cffc1e8b52332b17572ccf983d8b2ef695cd525a9fdbc3 | Navy | Message options over a note | **excluded** | An actual message password is visible behind the modal; never published. The password is intentionally not transcribed here. |
| IMG_0538 | 0e635749ccb19e5e8538e6d009fea23915d697d39fdaaf07249fde351ebe416d | Navy | Attachment menu | used | native-navy-attachments |
| IMG_0543 | 483b2008e53c711be30f398d7eed659ac121b7921826ba8c432824cc1d741783 | Navy | Payment chooser | used | native-navy-payment |
| IMG_0564 | 5c3d1f081ffc6d272dc3819c0bca5d7de02ea1db495d5da7097c834eaae43a12 | Sand | Wallet: 15.00007 XLM, USDC 0, EURC 0 | used, **redacted** | native-sand-wallet; the entire truncated public-address field is filled over before export. The site claims neither Testnet nor Mainnet. Paired with IMG_0542 (Navy). |
| IMG_0568 | 57b51799592edac35961ce8654d5c632b5a90995a7a9b31a4d5e4710b4ec10f8 | Sand | Active audio call | omitted | Redundant with call chooser |
| IMG_0569 | ed5a06011dee7c15a136eed0daae1d7088502a7502418a73aef43cc900308971 | Navy | Choose call type | used | native-navy-call |
| IMG_0571 | 6e0fc08eb86f24e5d31fb0c50e0330d544203a70bbbbd92cc384f4941373bada | Navy | Active audio call | omitted | Redundant with call chooser |
| IMG_0572 | 7faf586d4888b369814cd4bc2dd27139d57281a6ae24a6fdced2ed16dbc9b3e3 | Sand | Choose call type | used | native-sand-call |


### Second review (remaining 43 originals)

SHA-256 is listed for every published original (and the redacted intermediate).

| Source | Theme | Motif | Status | Asset / notes |
|---|---|---|---|---|
| IMG_0515 | Sand | “Let them scan your code”, animated pairing QR frame | **excluded** | Scannable pairing packet |
| IMG_0516 | Sand | “Scan their code”, camera view | omitted | Camera frame only, not informative |
| IMG_0517 | Sand | Rendezvous Code start | omitted | Not needed; no gap it fills |
| IMG_0518 | Sand | Rendezvous “Waiting” with invitation code | **excluded** | Live invitation code visible |
| IMG_0519 | Sand | Check TAN with own TAN | **excluded** | Verification TAN visible |
| IMG_0520 | Sand | “iPhone to iPhone”: I start / I receive / Cancel | used | native-sand-nearby (pair with 0554); replaces legacy black/green app-nearby |
| IMG_0521 | Sand | “You start”, Create my code | omitted | Redundant with 0520 |
| IMG_0522 | Sand | “You receive” | omitted | Redundant with 0520 |
| IMG_0524 | Sand | Personal notes with a note showing a password | **excluded** | Password visible (not transcribed) |
| IMG_0525 | Sand | Message actions over that note | **excluded** | Same password visible behind modal |
| IMG_0526 | Sand | Contact manage (name, photo, delete) | omitted | Not needed |
| IMG_0530 | Sand | Conversation “IPhone B”, Decrypt tab, no messages | used | native-sand-conversation (pair with 0539); replaces app-sand-conversation preview and legacy app-received |
| IMG_0531 | Sand | Settings: language, Sand design, security profiles | used | native-sand-settings (pair with 0544) |
| IMG_0532, IMG_0533 | Sand | Settings: transfer methods / security & calls | omitted | Redundant with 0531 |
| IMG_0536 | Navy | Personal notes with password note | **excluded** | Password visible |
| IMG_0539 | Navy | Conversation “IPhone B”, Decrypt tab | used | native-navy-conversation |
| IMG_0540 | Navy | Conversation, Encrypt tab | omitted | Pair partner is 0539 (Sand has only Decrypt) |
| IMG_0541 | Navy | Contact manage | omitted | Not needed |
| IMG_0542 | Navy | Wallet 15.00007 XLM, USDC 0, EURC 0 | used, **redacted** | native-navy-wallet; whole truncated address field (approx. x75–1130, y640–790) filled with field colour before export; replaces app-navy-wallet preview |
| IMG_0544 | Navy | Settings: language, design, security profiles | used | native-navy-settings |
| IMG_0545, IMG_0546 | Navy | Settings sub-sections | omitted | Redundant |
| IMG_0547 | Navy | “Add someone” pairing methods | used | native-navy-pairing-methods (pair with 0513); SHA-256 64628ec58d4a330cd35e4f9ff7fdee1a715ef1ca8acac2f0388d3ff468557dd6 |
| IMG_0548 | Navy | QR-Code Send/Receive chooser (no QR) | used | native-navy-pairing-qr (pair with 0514) |
| IMG_0549 | Navy | “Let them scan your code” QR | **excluded** | Scannable pairing packet |
| IMG_0550, IMG_0551 | Navy | Scan their code / camera | omitted | Not informative |
| IMG_0552 | Navy | Rendezvous start | omitted | Not needed |
| IMG_0553 | Navy | Rendezvous waiting with invitation code | **excluded** | Invitation code visible |
| IMG_0554 | Navy | “iPhone to iPhone” | used | native-navy-nearby |
| IMG_0555, IMG_0557 | Navy | You start / You receive | omitted | Redundant |
| IMG_0556 | Navy | “You start” with pairing QR packet | **excluded** | Scannable pairing packet |
| IMG_0558 | Navy | Check TAN | **excluded** | TAN visible |
| IMG_0559 | Navy | XLM transactions with partial counterpart addresses | **excluded** | Address fragments and timestamps; not needed |
| IMG_0560 | Navy | Receive: full address + QR | **excluded** | Full scannable wallet address |
| IMG_0562 | Navy | “Prepare payment” form, empty recipient | used | native-navy-prepare-payment; replaces legacy app-payment-offer |
| IMG_0563 | Navy | Wallet manage (recovery phrase / delete buttons, no phrase) | omitted | Recovery-related screen, kept off the site |
| IMG_0565 | Sand | Receive: full address + QR | **excluded** | Full scannable wallet address |
| IMG_0566 | Sand | “Prepare payment” form | used | native-sand-prepare-payment |
| IMG_0567, IMG_0570 | Sand / Navy | Call connecting | omitted | Redundant with call chooser |

The legacy `app-payment-request` (black/green) is replaced by the existing payment-chooser
pair (IMG_0543/IMG_0529, “Request”/“Offer”): the only dedicated receive screens (0560, 0565)
show a full scannable address and are excluded.

SHA-256 of newly published originals: 0520 aee4e1dcda50432f04759206f3daacf018a1e2dc25bd75d0417a0d7e4d2390b4,
0530 d47abb2260bef7a73685675d5a0034c71fbea2bbaac669c66706c6e27b699f7d,
0531 059ebb2574760383ecea6861e8de97ead4c731f798f4fe87b02b31dd2e46772b,
0539 b06d95f05f3f532f44fa01cc1631f3673c15dbb1abc94285915f1cd788ff0fb1,
0542 e254b958a456a1d52e8a48e1d9dcabc1f3c83575a054ba7d34afc4e94168a87d (redacted intermediate 6fa9914f1d377c56fbaa9b7ab648a4ca655c53b80affdd0829188b666fef6077),
0544 8228a90b81b0e2d2a2a8f2b510c44cb364b8fc99c9dcfde3441511689ec62894,
0548 fdabd05f98ec0e325c8985e2d3eec676d47f91c516e5a2b8cb3ba6171d6179f6,
0554 e50b1345cf4c842542931f3a22af343899b06652f0ca047b0cecba1fcb090ca0,
0562 331d41ad09776e3c0ecd6c13f4ac2423deab6c0106216218ecb5470729a943b4,
0566 7e8b2d03f86295c861f4b77fe28a5a74f989091f9a6a84663d334ad8e40b3553.

## Remaining browser app preview (fallback, labelled “App-Vorschau / app preview”)

- `app-sand-contacts.webp` – Sand contacts list; no Sand contacts original exists among all 60.

Removed (black/green legacy or superseded by originals): `app-nearby`, `app-received`,
`app-payment-offer`, `app-payment-request`, `pairing-de`, `pairing-en`,
`app-navy-conversation`, `app-sand-conversation`, `app-navy-wallet`, `app-pairing`,
`app-attachments`, `app-protection`, `app-calls`, `app-navy-login`, `app-sand-login`,
`app-navy-contacts`, `app-sand-wallet`. The hero video and its poster are unchanged.
