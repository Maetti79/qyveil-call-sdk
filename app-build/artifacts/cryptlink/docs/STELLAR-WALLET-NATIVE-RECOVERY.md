# Native recovery and transaction construction — qualification boundary

## Available implementation

- Native Testnet create/open/backup/restore entry; the custody bridge capability
  is versioned so an older binary does not offer unsupported restore actions.
- English BIP-39 import with 12/15/18/21/24 words, checksum verification,
  empty additional BIP-39 passphrase, SEP-0005 derivation.
- Phrase and PIN inputs remain in native UIKit. Only a public `G…` address may
  return to React. No clipboard import/export, arbitrary signing or raw-seed API.
  Phrase entry uses a standard secure `UITextField`, not unsupported multi-line
  secure text-view behaviour. Never import a funded wallet's phrase into this
  unqualified Testnet flow: SEP-0005 derives the same account on both networks.
- Capture/lifecycle cancellation, normal-session/PIN proof, ten-minute dialog
  expiry and short-lived single-use native restore approval remain required.

## Preserving an existing wallet after message-PIN reset

The message credential remains a distinct authority. A new normal message PIN
must not grant access to a preserved wallet, even if its digits are identical.
Restore must prove possession of the original seed.

The native record format now supports a version-2 recovery wrap:

1. The existing random 32-byte wallet encryption root still encrypts the
   authenticated private payload using AES-256-GCM.
2. HKDF-SHA-256 derives a separate, network/domain-separated recovery key from
   the SEP-0005 Ed25519 seed. AES-256-GCM under this key protects the same random
   root. This is not the Stellar transaction-signing operation.
3. The payload authenticates the recovery box, roots, network and record version.
4. Restoring words must open that recovery box and payload and match both the
   payload seed and recomputed public key. A different valid mnemonic fails.
5. Only then can the same root be wrapped with the current normal PIN and the
   payload bound to the current message credential.
6. Commit checks the original record and credential snapshots, live native
   admission, exact prepared-record intent and single-use approval. A mismatch,
   cancellation or read failure cannot become permission to erase/recreate.

Version-1 records remain readable through their original authenticated access.
That access can migrate them to version 2 without changing the account.
A version-1 record without recovery wrapping cannot be adopted merely by
supplying a new PIN and words; unavailable original access fails explicitly.
Older binaries cannot read a migrated version-2 record. Keep the standard
recovery phrase independently; do not treat a binary downgrade as recovery.

**This recovery construction requires independent review and Apple runtime
qualification. Using standard CryptoKit primitives does not qualify the whole
construction or justify enabling Mainnet funds.** Data clearing is best effort:
Swift/UIKit/CryptoKit copies cannot be claimed fully erased.

## Native transaction wire format

The internal constrained builder covers a single Stellar classic Payment or
explicit XLM CreateAccount, not arbitrary XDR, fee bumps, contracts, custom
issuers or multiple operations. It supports pinned XLM/USDC/EURC identities,
exact integer amounts, full-width sequence numbers, bounded fees and time
bounds, no/text/ID memos and fixed Testnet/Mainnet signature-preimage network IDs.
It accepts no caller-provided digest or alternate network ID.

Run `pnpm --filter @workspace/cryptlink test:wallet-native-transactions`.
The real Foundation-free Swift builder is interpreted and compared byte-for-byte
with the installed Stellar SDK for unsigned envelopes and signature preimages
on both networks. Negative cases check addresses, amounts, sequence, fee, memo,
activation and lifetime limits.

These checks establish **serialization compatibility**, not spend authorization,
network/account evidence, a signature, successful submission or device safety.
The builder is internal and is not exposed as a signing bridge.

## Still required before a complete sending wallet

- Independently review the native recovery construction.
- Run the Apple CryptoKit store/recovery fixtures and compile the full app.
- Qualify capture protection, import, cancellation and recovery on signed iPhones.
- Implement trusted native payment review, fresh native network/account/reserve/
  signer/trustline validation and exact purpose-bound signing.
- Implement a crash-durable submission journal and ambiguous-result reconciliation
  that never silently creates a second payment after a timeout.
- Add explicit stablecoin trustline setup/confirmation and its reserve checks.
- Qualify the complete Testnet journey before controlled Mainnet release.

Mainnet remains available for explicitly consented public-address inspection,
not native creation, restoration or spending. No real-money release, Apple build,
GitHub dispatch or deployment was started by these changes.
