# Native chat payments — implementation and verification

## Scope

The existing chat-payment interface now supports iOS as well as Web, for Stellar
Testnet and Mainnet. No backend API changes are required.

- “Payment” opens Request / Offer using the existing colors and components.
- Request publishes amount, asset and own receiving address inside the
  encrypted chat message; it does not authorize spending.
- Offer requires protected native PIN approval before sending. The recipient
  accepts by returning their address in an encrypted acceptance.
- Native acceptance processing requires an authenticated incoming message for
  the same connection and an exact matching, unexpired, single-use approval.
- The approval is limited to five minutes, the approved network/source/asset/
  amount and invoice memo. The native fee ceiling remains 10,000 stroops.
- The native signer independently constructs the payment from fixed Horizon
  endpoints. Keys and PINs are not returned to JavaScript; there is no generic
  caller-supplied XDR signing bridge.
- Normal payment requests use a fresh native review and PIN.
- Protected native message summaries display direction, asset and amount, not
  payment JSON. Their details dialog is independent of the message read timer.
- Receipts are sent only for confirmed transactions. A signed transaction is
  journaled before submission; unknown outcomes are reconciled by hash rather
  than issuing another transfer. Per-invoice results are bound to the original
  network, source, destination, asset, exact amount and memo.
- Leaving the conversation, locking/backgrounding or changing scope clears
  native advance approvals. Reopening a card observes the existing operation.

## Verified on the development host

- TypeScript check.
- 135 actual Swift policy checks, both networks and all three supported assets.
- Existing SDK-matched native transaction serializer tests.
- Real shared React components with mocked wallet/platform dependencies:
  request, offer, native PIN delegation, pay/accept, pending/failure cases,
  network mismatch, single in-flight action and background closure.
- Real chat adapter against a mocked native bridge: scope gates, no PIN
  forwarding, joined acceptance, receipt deduplication and foreground recovery.
- Existing native authorization, native client and store source/guard checks.
- Existing message-reader lifecycle tests, with payment dependencies isolated.
- Swift syntax parsing, not Apple SDK type checking.
- Running Expo preview starts successfully.

## Not established by these tests

The live browser regression reached onboarding, Settings and the empty Testnet
wallet screen, but stopped before wallet creation to avoid exposing a recovery
phrase in browser screenshots. It did not verify a live paired payment.

Apple CryptoKit/Keychain runtime tests require macOS. A new signed native build
and iPhone testing are still required for protected summary taps, native PIN
review, acceptance-driven payments, lock/background interruption, and result
reconciliation. No funds were moved during implementation or verification.

Old native binaries without the chat-payment capability cannot execute these
new native flows. A backend republish or JavaScript-only update is insufficient.
