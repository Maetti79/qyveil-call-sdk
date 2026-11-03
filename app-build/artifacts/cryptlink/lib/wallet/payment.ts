import { Account, Asset, Memo, Operation, TransactionBuilder } from '@stellar/stellar-sdk/base';
import { decimal, stroops } from './amount';
import { assetsFor, NETWORKS, publicAccount, walletNetwork, type AssetCode, type WalletNetwork } from './stellar';
import { parseAccount, type AccountSnapshot } from './horizon';

// Preparation only. This module cannot obtain keys, authorize, sign or submit.
// A native signer must independently reconstruct the operation and show its
// effects. Comparing a user-approved opaque digest is NOT sufficient.
export type PaymentInput = {
  network: WalletNetwork;
  source: string;
  destination: string;
  asset: AssetCode;
  amount: string;
  memo: { type: 'none' } | { type: 'text'; value: string } | { type: 'id'; value: string };
  activateDestination: boolean;
};
export type PaymentEvidence = {
  source: unknown;
  destination: unknown; // null means verified Horizon 404, not request failure
  ledger: unknown;
  observedAt: number;
};
export type PaymentDraft = {
  network: WalletNetwork; source: string; destination: string;
  asset: AssetCode; issuer: string | null; amount: string;
  memo: PaymentInput['memo']; operation: 'payment' | 'createAccount';
  feeStroops: string; sequence: string; minTime: number; maxTime: number;
  xdr: string; hash: string;
};
const MAX_I64 = 9_223_372_036_854_775_807n;
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('INVALID_RESPONSE');
  return value as Record<string, unknown>;
}
function integer(value: unknown, max = MAX_I64): bigint {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,19})$/.test(value) || BigInt(value) > max) throw Error('INVALID_RESPONSE');
  return BigInt(value);
}
function balance(account: AccountSnapshot, asset: AssetCode) {
  const value = account.balances.find(row => row.code === asset);
  if (!value) throw Error('INVALID_RESPONSE');
  return value;
}
function memoValue(raw: PaymentInput['memo']): PaymentInput['memo'] {
  const memo = record(raw);
  const keys = Object.keys(memo).sort().join(',');
  if (memo.type === 'none' && keys === 'type') return { type: 'none' };
  if (keys !== 'type,value' || typeof memo.value !== 'string') throw Error('INVALID_MEMO');
  if (memo.type === 'id') {
    try { integer(memo.value, 18_446_744_073_709_551_615n); } catch { throw Error('INVALID_MEMO'); }
    return { type: 'id', value: memo.value };
  }
  if (memo.type === 'text' && memo.value.length <= 28 && new TextEncoder().encode(memo.value).length <= 28 &&
      !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(memo.value) &&
      !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(memo.value)) {
    return { type: 'text', value: memo.value };
  }
  throw Error('INVALID_MEMO');
}

/** Restricts initial transfers to a standard single-key account, one operation,
 * a pinned asset, ordinary G destination, a bounded fee and 120-second window.
 * The ledger/account responses remain third-party observations, not proof.
 */
export function preparePayment(input: PaymentInput, evidence: PaymentEvidence, now: number): PaymentDraft {
  const network = walletNetwork(input.network);
  const source = publicAccount(input.source), destination = publicAccount(input.destination);
  if (source === destination) throw Error('SAME_ACCOUNT');
  if (typeof input.activateDestination !== 'boolean') throw Error('INVALID_OPERATION');
  const amount = stroops(input.amount);
  if (amount === 0n) throw Error('INVALID_AMOUNT');
  const asset = assetsFor(network).find(row => row.code === input.asset);
  if (!asset || source === asset.issuer || destination === asset.issuer) throw Error('UNSUPPORTED_ASSET_OPERATION');
  const memo = memoValue(input.memo);
  if (!Number.isSafeInteger(now) || now < 1 || now > 4_000_000_000 || !Number.isSafeInteger(evidence.observedAt) ||
      evidence.observedAt > now || now - evidence.observedAt > 30) throw Error('STALE_ACCOUNT');
  const ledger = record(evidence.ledger);
  if (!Number.isSafeInteger(ledger.base_fee_in_stroops) || (ledger.base_fee_in_stroops as number) < 100 ||
      (ledger.base_fee_in_stroops as number) > 10_000) throw Error('FEE_LIMIT');
  // Deliberate hard cap: 0.001 XLM per operation. Never auto-raise or retry with
  // a new sequence number. Surge pricing can require a new explicit approval.
  const fee = BigInt(ledger.base_fee_in_stroops as number);
  const sender = parseAccount(network, source, evidence.source, evidence.ledger);
  const recipient = parseAccount(network, destination, evidence.destination, evidence.ledger);
  if (!sender.activated) throw Error('SOURCE_NOT_ACTIVE');
  const rawSender = record(evidence.source);
  const sequence = integer(rawSender.sequence);
  if (sequence === MAX_I64) throw Error('INVALID_SEQUENCE');
  // Do not construct transfers that assume ownership of a multisig/delegated
  // account. A matching seed alone is not sufficient for those accounts.
  const thresholds = record(rawSender.thresholds);
  if (thresholds.low_threshold !== 0 || thresholds.med_threshold !== 0 || thresholds.high_threshold !== 0 ||
      !Array.isArray(rawSender.signers) || rawSender.signers.length !== 1) throw Error('UNSUPPORTED_ACCOUNT');
  const signer = record(rawSender.signers[0]);
  if (signer.key !== source || signer.type !== 'ed25519_public_key' || signer.weight !== 1 ||
      rawSender.num_sponsoring !== 0 || rawSender.num_sponsored !== 0) throw Error('UNSUPPORTED_ACCOUNT');
  const native = balance(sender, 'XLM');
  if (native.available === null || stroops(native.available) < fee + (asset.issuer === null ? amount : 0n)) {
    throw Error('INSUFFICIENT_XLM');
  }
  const sending = balance(sender, asset.code);
  if (sending.available === null || stroops(sending.available) < amount) throw Error('INSUFFICIENT_ASSET');
  let operation: PaymentDraft['operation'] = 'payment';
  if (!recipient.activated) {
    if (!input.activateDestination) throw Error('DESTINATION_NOT_ACTIVE');
    if (asset.issuer !== null || memo.type !== 'none') throw Error('INVALID_ACTIVATION');
    if (amount < stroops(recipient.reserve)) throw Error('ACTIVATION_RESERVE');
    operation = 'createAccount';
  } else {
    if (input.activateDestination) throw Error('DESTINATION_ALREADY_ACTIVE');
    const data = record(record(evidence.destination).data);
    // SEP-29 account memo requirement. Unknown data is rejected rather than
    // guessing that a custodial destination does not require a memo.
    if ('config.memo_required' in data && data['config.memo_required'] !== 'MQ==') throw Error('INVALID_RESPONSE');
    if (data['config.memo_required'] === 'MQ==' && memo.type === 'none') throw Error('MEMO_REQUIRED');
    if (asset.issuer !== null) {
      const receiving = balance(recipient, asset.code);
      if (receiving.state === 'missing-trustline') throw Error('DESTINATION_TRUSTLINE');
      if (receiving.state === 'unauthorized') throw Error('DESTINATION_UNAUTHORIZED');
      if (receiving.capacity === null || stroops(receiving.capacity) < amount) throw Error('DESTINATION_CAPACITY');
    }
  }
  const txMemo = memo.type === 'none' ? Memo.none() : memo.type === 'text' ? Memo.text(memo.value) : Memo.id(memo.value);
  const minTime = Math.max(0, now - 5), maxTime = now + 120;
  const builder = new TransactionBuilder(new Account(source, sequence.toString()), {
    fee: fee.toString(), networkPassphrase: NETWORKS[network].passphrase,
    timebounds: { minTime, maxTime }, memo: txMemo,
  });
  builder.addOperation(operation === 'createAccount'
    ? Operation.createAccount({ destination, startingBalance: decimal(amount) })
    : Operation.payment({ destination, amount: decimal(amount),
      asset: asset.issuer === null ? Asset.native() : new Asset(asset.code, asset.issuer) }));
  const tx = builder.build();
  return {
    network, source, destination, asset: asset.code, issuer: asset.issuer, amount: decimal(amount),
    memo, operation, feeStroops: fee.toString(), sequence: (sequence + 1n).toString(),
    minTime, maxTime, xdr: tx.toXDR(), hash: Array.from(tx.hash(), byte => byte.toString(16).padStart(2, '0')).join(''),
  };
}
