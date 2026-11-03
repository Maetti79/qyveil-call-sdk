# Stellar wallet integration — implementation boundary

## Current deliverable

### App-PIN policy

There is one app PIN, not a separate wallet PIN. In the browser, normal app
login establishes an in-memory, non-extractable key for creating a PIN-wrapped
wallet without another prompt. Deletion requires a confirmation dialog but no
second PIN. Restoring, revealing recovery words and authorizing a transfer
still require a fresh normal app PIN. A transfer approval is single-use and
bound to the exact transaction. Native iPhone creation/deletion still require
a fresh PIN: their existing PIN-bound wallet format cannot safely lose its
PIN prompt without a qualified native storage redesign. Native Mainnet
custody/signing remains gated pending
Apple/device qualification; the separately authorized browser implementation
supports both networks for development.

After a normal app login, viewing the wallet/balances, showing the receive
address and preparing/sharing payment requests require no further PIN.
The native login prepares only a public-address cache in memory, never a cached
PIN, seed or wallet root. Lock/Panic clears the cache; a failed ownership check
does not silently adopt a preserved wallet.

Deleting removes only this iPhone's local wallet keys, not the Stellar account
or its funds. It requires backup acknowledgement, fresh normal app PIN and an
exact one-use native deletion approval. Message Panic never invokes deletion.

The browser now uses real wallet dialogs, not a simulated preview. Enable
**Settings → Experimental → Wallet (Stellar)** and select Testnet or Mainnet.
Both networks have the same creation/import, backup, receive, trustline,
review, fresh app-PIN and transaction-status flow. Wallets are manually funded.
Browser custody uses local AES-256-GCM records with PBKDF2-SHA-256 PIN wrapping
and standard SEP-0005 recovery. It is development-grade: scripts/extensions,
offline PIN guessing and the browser runtime are not isolated like iOS Keychain.
Public Stellar transactions are neither confidential nor post-quantum protected.
The browser wallet queries Horizon automatically when an already backed-up
wallet overview opens. Pull down to refresh; there is no refresh icon.
The top-right Manage link opens a separate wallet-management screen containing
Backup (fresh app PIN required) and Delete (confirmation required). Opening
Manage does not query Horizon. Returning after deletion clears the overview.
The receive address itself remains available offline. The Horizon provider
sees the wallet address and the device IP; initiating a transfer also queries
Horizon for account/transaction evidence. There is no separate consent toggle.
The former fixed-data dialog preview and its entry points have been removed.
Browser tests do not qualify native UIKit, Keychain or screen protection.

### Two-party chat payments (browser)

The centered Payment action opens Request / Offer. Both let the user choose
XLM, USDC or EURC on the network selected in Settings.

- A request sends the amount and the owner's receiving address without another
  PIN. The other party reviews the locked payment and approves spending with PIN.
- An offer requires fresh app-PIN approval before sending. The recipient accepts
  by sending their own wallet address in an encrypted response. Only a matching
  active sender approval can redeem that response automatically.
- Offer approval is single-use, contact/owner/wallet/network/asset/amount bound,
  expires within five minutes and caps the fee at 0.001 XLM. Both wall and
  monotonic clocks bound it. Background, lock, wallet/network/credential changes,
  cancellation or restart invalidate unused approval. No raw PIN is retained.
- Fresh Horizon evidence and the existing reconstructed transaction plan are
  required at redemption. The durable transaction journal is written before
  submission; duplicate acceptance shares the same result, not a second payment.
- Control messages use normal MLS encryption and its existing transport paths,
  without overwriting the user's draft or inheriting one-time/password options.
  Existing encrypted packets are resent, never re-encrypted because delivery
  failed. Share/QR still need manual delivery when Push/P2P is unavailable.
- Chat summaries contain only asset, amount and money-direction arrow. Tapping
  opens details/actions; neither requests nor offers put JSON in the textbox.
  Acceptance is not confirmation. Only ledger-confirmed results produce receipts.

This automatic preapproval is browser-only. Native custody does not fall back
to this browser signer; native two-party signing requires separate implementation
and signed-device evidence. Stellar ledger activity remains public and Ed25519
signatures are not post-quantum protected.

The Experimental Wallet toggle remains off by default. Enabling it adds the
Wallet tab between Connections and Settings. Experimental profile changes clear
the opt-in. A separate persisted network selection defaults to Testnet; switching
to Mainnet changes the network, not the browser feature set.

The public account view remains **read-only**. A new native iPhone onboarding
path can create, save, restore and reopen a **Testnet-only** wallet and show its recovery
phrase after normal-PIN approval. Recovery import supports standard English
12/15/18/21/24-word phrases with an empty extra BIP-39 passphrase only.
It is not a completed or device-qualified
self-custody wallet. JavaScript accepts only a public Stellar `G…` account address,
never a mnemonic, secret seed, arbitrary endpoint or transaction. Ownership of
a manually entered address is not verified.

- Stellar SDK public-key checksum validation.
- Testnet and Mainnet Horizon endpoints are fixed and checked against the
  expected network passphrase before disclosing an account in a request.
- Public account queries require a separate explicit consent. The Horizon
  operator receives the address and connection metadata including IP address.
- No automatic clipboard reading, background polling, faucet funding, POST,
  transaction submission, JavaScript-accessible seed generation, signing or secret import.
- XLM, Circle USDC and Circle EURC use different network-specific issuer pins.
  Ticker-only counterfeit tokens are not accepted as supported assets.
- Exact seven-decimal integer arithmetic; minimum reserve includes subentries,
  sponsoring and sponsored entries, and available balances subtract selling
  liabilities. Available XLM is shown **before fees**.
- Missing accounts, trustlines, authorization and receive limits are distinct
  from connectivity and malformed-response errors. A failed refresh retains a
  marked stale result, never substitutes a zero balance.
- Receive QR/share payloads use SEP-7 with an explicit network passphrase and
  the selected asset identity. Copy copies only the public address, with an
  explicit network/memo warning.
- Addresses and balances are held only in memory, cleared on background,
  navigation away, profile/toggle changes and network switches. Pending
  requests are aborted; late responses cannot republish cleared data.
- No wallet account, recipient address, balance or seed is added to contacts,
  messages, AsyncStorage, backend storage or push payloads.

Horizon responses are third-party observations, not independent ledger proofs.
An entered address may exist on both networks. Selecting a network does not
prove ownership, transfer funds, create a trustline or activate an account.

## Native security boundary still required

Qyveil's existing native Panic PIN clears message state. The wallet product
requires a different behavior: preserve the real wallet but hide its state and
deny all signing, exports and deletion in Panic mode. A successful normal
message-vault unlock therefore must not be treated as permanent wallet spending
authorization.

A native authorization boundary and a restricted native-only Testnet
onboarding dialog are implemented, without payment signing capabilities:

- Native login distinguishes a normal PIN from an actually used Panic PIN.
  Message cleanup completion does not promote the Panic session to normal.
- iOS account inspection requires a positively identified normal native
  session. Old or partial native builds fail closed with an upgrade message;
  browser custody is independent and does not satisfy that native qualification gate.
- A normal PIN can authorize an exact purpose, network and intent digest.
  The existing native PIN attempt limiter is used; Panic fallback is disabled
  for authorization. No PIN, vault key or signing key is returned.
- Each intent requires a fresh PIN check. Grants are one-use, expire after
  30 seconds on the monotonic clock and are invalidated by lock, inactive
  state, another attempt and explicit cancellation. The app cancels on tab,
  network, consent and availability changes.
- Screen protection must be enabled and no screen capture active for sensitive
  authorization, including when the PIN check completes.
- The native signer, when implemented, must reconstruct the exact intent from
  its validated transaction and consume the matching grant internally.
  JavaScript cannot consume grants. There is no generic signing bridge.

This is a building block, **not** a complete wallet custody boundary, native
payment confirmation, device qualification or permission to enable Mainnet
writes. In particular, approval of a digest is not validation of a transaction's
contents. Transaction parsing, trusted confirmation and an end-to-end,
device-qualified custody/recovery flow still need implementation.

### Native wallet seed store — Testnet onboarding only

There is now a separate native storage component for a locally derived
32-byte Stellar Ed25519 seed. Expo can request a native Testnet dialog and
receive its public G-address only. There is no raw seed/phrase/import/sign
bridge. Mainnet custody and funding are not enabled.

- Testnet and Mainnet have distinct records in a dedicated, nonsynchronizing
  Keychain service with `WhenPasscodeSetThisDeviceOnly` accessibility. Message
  Panic, message deletion and the message device-secret lifecycle do not erase
  or unwrap these records. Removing the device passcode or losing the device
  can still make device-bound data permanently inaccessible.
- A random 256-bit root encrypts the seed payload with CryptoKit AES-256-GCM.
  The existing native Rust Argon2id/AES-256-GCM wrapper protects that root with
  the app PIN; its existing primitive is reused, not the message vault key or
  message device secret. Network, record version and wrapped-root list are
  authenticated under a wallet-specific payload context.
- The encrypted payload binds access to the actual normal message credential.
  Resetting/recreating message storage, even with the same PIN digits, does not
  adopt a preserved wallet. Future recovery must explicitly prove ownership.
- A native-computed create/restore intent binds the public key and network.
  A fresh normal PIN and the exact single-use approval are required before
  insertion; an existing, malformed or inaccessible wallet is never silently
  replaced. Secret access stays internal; phrase disclosure occurs only in the
  protected native dialog after another exact one-use normal-PIN approval.
- The PIN-change path prepares encrypted transitions without writing, checks
  foreground/epoch and current credentials, and updates wallet records before
  committing the message PIN. Temporary dual wrappers preserve the old PIN if
  a write or the process fails before the message commit. After success they
  are compacted to the new credential only. Failed cleanup locks the wallet,
  not the successfully changed message PIN; a subsequent normal wallet opening
  must finish compaction before returning any wallet information.
- Temporary `Data` buffers are cleared on best-effort paths. This is **not**
  a claim of whole-process erasure: Swift/Foundation/CryptoKit can make copies.

Wallet-only restoration/deletion, anti-rollback witness, payment journal and
signer are not implemented. The native onboarding flow is described below.
Ed25519 account signatures are conventional Stellar signatures, not
post-quantum signatures. Do not enable real-money funding or Mainnet custody
merely because the Testnet helpers exist.

Do not put a wallet secret in the browser key-storage fallback or expose a
generic native “get private key”/“sign arbitrary bytes” bridge to work around
this gap.

Before enabling self-custody:

1. Review and qualify the device-bound store and native create/backup flow;
   qualify recovery import with screen protection and ownership proof.
2. Enforce normal PIN versus Panic at the native operation boundary, including
   direct calls, suspension, restart, PIN changes and in-flight operations.
3. Bind each single-use payment authorization to the exact network, source,
   recipient, amount, full asset identity, memo, operation effects and fee.
4. Add real trustline and account activation approvals, bounded spending and
   an ambiguity-safe durable transaction journal. Timeout is not permission
   to submit a newly sequenced second payment.
5. Complete wallet-only deletion/restore safeguards without changing the
   existing message Panic/erase policy.
6. Add chat payment protocols with per-operation, nonpersistent recipient
   addresses and ledger-verified receipts; no automatic debit from a request.
7. Integrate only explicitly supported Stellar dApp operations, with individual
   PIN approvals, local Panic revocation and no blind signatures.
8. Compile on Apple, exercise signed iPhones and Testnet, and review the
   custody/signing path before permitting Mainnet writes.

## Confidential Payments later

The initial planned payment implementation uses the public Stellar ledger.
Chat encryption does not make ledger activity confidential and does not make
Stellar account signatures post-quantum secure. A future Confidential Payments
integration needs its own protocol, metadata, recovery and threat-model review.
It cannot make previous public transfers private retroactively.

## Payment preparation and native recovery primitives

The account screen now opens a **Prepare payment** sheet for activated public
accounts. This is not a Send capability or proof of ownership. There is no
enabled signing button, PIN spending prompt or transaction submission.

- Recipient queries require separate explicit Horizon consent and positive
  native normal-session admission before any address query on iOS.
- Queries verify the fixed network first; bounded GETs fetch both accounts and
  a recent ledger. Errors are never interpreted as a missing account.
- Only XLM and pinned Circle USDC/EURC are supported, not XRP or ticker-only
  tokens. Parsing uses exact integer stroops and string sequence numbers.
- SDK-generated unsigned XDR contains exactly one payment or an explicitly
  requested XLM account activation, a checked memo, bounded fee and a
  120-second transaction time window. The UI review expires within 30 seconds
  of the query start. Both limits are preparation limits, not native approval.
- Source reserve, selling liabilities, fee coverage, destination trustline,
  authorization, buying liabilities and capacity are checked. Unsupported
  multisig/delegated/sponsored source configurations are rejected.
- SEP-29 memo-required destinations are handled. Stablecoin transfers to an
  issuer and implicit activation are not supported.
- Background, account/network change, close, edits and consent revocation
  discard/abort pending preparation. There is no automatic retry/submission.
- Confirmation shows the complete source, destination, asset issuer, network,
  amount, memo, fee, sequence and draft hash and explicitly says nothing has
  been transferred. This is still JavaScript review, **not** the future trusted
  native payment confirmation.

`WalletRecovery` is an internal Swift-only BIP-39 / SEP-5 primitive, without an
Expo bridge or any network/persistence/clipboard operation:

- Generates 24 English words from 256 bits of native secure randomness.
- Validates standard English BIP-39 lengths and checksum before derivation.
- Uses Apple's CommonCrypto PBKDF2-HMAC-SHA512 with 2048 iterations and CryptoKit
  SLIP-0010 hardened derivation at `m/44'/148'/0'`.
- BIP-39 passphrases use NFKD normalization; they are not the Qyveil PIN.
  New generation uses the empty passphrase. No passphrase UI exists yet.
- The same phrase/passphrase has the same standard key on both networks.
  Network selection does not create a second recovery identity. Independently
  generated wallets have independent random phrases.
- The official English dictionary is bundled locally and checked against
  SHA-256 `2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda`.
  Source: https://github.com/bitcoin/bips/blob/master/bip-0039/english.txt
- Apple-host fixtures compare fixed public SEP-5 vectors, test checksum
  rejection, NFKD, random generation and dictionary integrity. These fixtures
  have **not run on Apple in this workspace**.

Do not connect funding to the primitive alone. Still missing from the requested
full wallet are device qualification of the protected create/restore/
backup dialog, trustline approvals, transaction reconstruction and trusted native
confirmation, constrained signing, ambiguity-safe durable submission/recovery
and signed-iPhone/Testnet qualification. Mainnet writes remain unavailable.

### Native Testnet onboarding

- New iPhone binaries expose a separate versioned native-dialog capability.
  Web and older binaries do not fall back to JavaScript secret handling.
  Mainnet is rejected inside the native boundary, not just hidden in the UI.
- Creation requires a fresh normal app PIN before native 24-word generation.
  Nothing is saved until three distinct, securely sampled word positions have
  been confirmed and the normal PIN has been checked again.
- Three incorrect word confirmations cancel the flow. The native dialog has a
  ten-minute monotonic lifetime. Work taking 30 seconds or more is rejected.
- PIN, words, seed and private key never travel through Expo. Only a
  checksum-valid public G-address is returned. It fills the public inspector;
  it does not grant Horizon consent or start a network request.
- An optional recovery phrase is stored **inside** the authenticated encrypted
  seed payload, not in UserDefaults, JavaScript or the backend. Legacy seed-only
  records remain readable; no missing phrase is fabricated. PIN transitions
  preserve the encrypted phrase.
- Expensive PIN/derivation/encryption work prepares native-only plans off-main.
  The main-queue commit verifies current session, capture protection, credential,
  lifecycle generation, record snapshot and exact one-use grant before writing
  or rendering. Existing wallet records are never overwritten.
- A dedicated secure-entry canvas must be installed before secret rendering.
  Screen protection must be enabled; captured screens, inactive/background
  state, lock and explicit cancellation revoke the flow and clear its views.
  There is no copy/share action or editable plaintext phrase field.
- **Qualification caveat:** secure-entry canvas behavior relies on UIKit
  internals and is not a public Apple screenshot-prevention guarantee. Linux
  source/host tests cannot establish screenshot/recording protection, Apple
  compilation, actual Keychain behavior, keyboard/VoiceOver privacy or device
  interruption correctness. Test those on signed iPhones before real funds.
- Swift/UIKit/CryptoKit can retain copies; clearing buffers and views is
  best-effort, not guaranteed whole-process secret erasure.
- A durable insert whose acknowledgement is interrupted must be reopened as an
  existing wallet, never "repaired" by overwriting or deleting it.

## Validation

Run `pnpm --filter @workspace/cryptlink test:wallet-onboarding` for the real
Foundation-free Swift backup policy and SDK-matched public StrKey vectors
(33 checks), source admission contracts and actual React entry component
fixtures. These do **not** execute the UIKit dialog or its capture behavior.

Run `pnpm --filter @workspace/cryptlink test:wallet`.

Run `pnpm --filter @workspace/cryptlink test:wallet-payments` for the preparation
engine and real modal component fixtures (138 engine checks plus UI lifecycle
checks). These exercise unsigned preparation, not signing or money movement.

Run `pnpm --filter @workspace/cryptlink test:wallet-recovery`. On Linux this
checks the dictionary/resource/source contracts and explicitly reports Apple
runtime tests as NOT RUN. On macOS it compiles and runs the real
CryptoKit/CommonCrypto derivation against official SEP-5 vectors. The GitHub
build template requires this with `--require-apple` before the app compile.

Run `pnpm --filter @workspace/cryptlink test:wallet-native` with a Swift host
compiler. It executes the actual Foundation-free authorization state machine
and the real PIN-open branching with explicit fixtures for Keychain, KDF and
attempt verification. It is not UIKit/Security/CryptoKit execution or an Apple
application build. The GitHub iOS build template runs these checks before the
unsigned application compile.

Run `pnpm --filter @workspace/cryptlink test:wallet-store` for storage source
contracts. On macOS this additionally compiles and executes the real store
against CryptoKit payload AES-GCM and the RFC 8032 Ed25519 public-key vector.
The runtime fixtures explicitly substitute Keychain storage, normal-PIN proof
and the Rust PIN wrapper; they do not qualify those dependencies. Linux checks
report that the Apple runtime suite has not run rather than simulating success.
The GitHub iOS build template requires this Apple host suite before app compile.
Apple host execution has **not** been performed in this Linux workspace;
actual Keychain, interruption and PIN-change behavior still need signed iPhones.

The suite checks amounts, public address validation, issuer/network matching,
reserves/liabilities/trustlines, malformed responses, error handling, explicit
consent, network confirmation, lifecycle cancellation and stale-result guards.
The current iOS JavaScript/Hermes export passes. This is not an Xcode archive,
signed device test, ledger proof, security certification or payment approval.

## References checked 2026-10-30

- https://developers.circle.com/stablecoins/usdc-contract-addresses
- https://developers.circle.com/stablecoins/eurc-contract-addresses
- https://developers.stellar.org/docs/data/apis/horizon/api-reference/resources/ledgers/object
- https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0007.md
- https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0005.md
