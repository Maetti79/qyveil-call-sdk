import { Account, Asset, Keypair, Operation, StrKey, TransactionBuilder } from '@stellar/stellar-sdk/base';
import { bytesToHex } from '@noble/hashes/utils.js';
import { assetsFor, NETWORKS, publicAccount, walletNetwork, type WalletNetwork } from './stellar';
import { decimal, stroops } from './amount';
import { fetchStellarAccount, parseAccount } from './horizon';
import { fetchPaymentEvidence } from './payment-query';
import { preparePayment } from './payment';
import { browserSession, assertBrowserSession, browserNormalSession, assertBrowserNormalSession, rotateBrowserWalletMaterial, subscribeBrowserSession } from './browser-session';
import { browserStorageReady, loadBrowserRecord, newBrowserRecord, openBrowserRecord, randomHex, saveBrowserRecord,
  unwrapRoot, walletExclusive, walletStorageKey, wrapRoot, type BrowserRecord } from './browser-store.web';
import { confirmHorizonNetwork, deleteJournal, lookupEntry, readJournal, reconcileEntry, transactionJSON, writeJournal, type JournalEntry } from './browser-journal.web';
import { parseChatPayment, paymentMemo, type ChatPayment } from './chat-payment';
import type { BrowserWalletAPI, BrowserWalletPublic, BrowserPrepared, BrowserPaymentResult } from './browser-wallet-types';
export type * from './browser-wallet-types';

type Plan = { view: BrowserPrepared; xdr: string; hash: string; maxTime: number; owner: string; version: number; snapshot: string };
const plans = new Map<string, Plan>();
type OfferApproval = { offer: ChatPayment; session: ReturnType<typeof browserSession>; snapshot: string;
  deadline: number; spent: boolean; destination?: string; result?: Promise<BrowserPaymentResult> };
const offers = new Map<string, OfferApproval>();
const offerRevocations = new Map<string, number>();
let offerEpoch = 0;
const clearOffers = () => { offerEpoch++; offers.clear(); offerRevocations.clear(); };
const offerKey = (connection: string, id: string) => {
  if (!connection || connection.length > 256) throw Error('INVALID_CONNECTION');
  return JSON.stringify([connection, id]);
};
subscribeBrowserSession(clearOffers);
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearOffers(); });
  globalThis.addEventListener('pagehide', clearOffers);
}
const now = () => Math.floor(Date.now() / 1000);
const textMemo = (tx: ReturnType<typeof TransactionBuilder.fromXDR>) => {
  if ('innerTransaction' in tx || tx.memo.type !== 'text') return null;
  return tx.memo.value instanceof Uint8Array ? new TextDecoder('utf-8', { fatal: true }).decode(tx.memo.value) : tx.memo.value;
};
const asPublic = (r: BrowserRecord): BrowserWalletPublic => ({ address: r.address, network: r.network, backedUp: r.backedUp });
const resultOnly = ({ kind, status, hash, network, source, destination, asset, amount, createdAt }: BrowserPaymentResult) =>
  ({ kind, status, hash, network, source, destination, asset, amount, createdAt });
function owned(network: WalletNetwork) {
  const session = browserSession();
  const stored = loadBrowserRecord(walletNetwork(network));
  if (!stored) throw Error('WALLET_NOT_FOUND');
  if (stored.record.owner !== session.owner) throw Error('WALLET_RECOVERY_REQUIRED');
  return { ...stored, session };
}
async function freshPIN(pin: string) {
  const session = browserSession();
  if (!/^\d{8}$/.test(pin)) throw Error('INVALID_PIN');
  await session.verify(pin);
  assertBrowserSession(session);
  return session;
}
function unchanged(network: WalletNetwork, snapshot: string) {
  if (localStorage.getItem(walletStorageKey(network)) !== snapshot) throw Error('WALLET_CHANGED');
}
function noPending(network: WalletNetwork, address: string) {
  if (readJournal(network, address).some(e => e.status === 'pending')) throw Error('ALREADY_PENDING');
}
function retainPlan(plan: Omit<Plan, 'owner' | 'version' | 'snapshot'>) {
  const { raw, session } = owned(plan.view.network);
  noPending(plan.view.network, plan.view.source);
  for (const [token, old] of plans) if (old.view.expiresAt <= now()) plans.delete(token);
  if (plans.size >= 16) throw Error('TOO_MANY_REVIEWS');
  plans.set(plan.view.token, { ...plan, owner: session.owner, version: session.version, snapshot: raw });
  return { ...plan.view };
}
/** Common, journal-before-submit signer. Only callers holding fresh approval enter here. */
async function executePlan(plan: Plan, session: ReturnType<typeof browserSession>, unlock: string | CryptoKey, guard = () => {}) {
  const { record, raw } = owned(plan.view.network);
  assertBrowserSession(session); guard();
  if (plan.owner !== session.owner || plan.version !== session.version || plan.snapshot !== raw ||
      plan.view.source !== record.address) throw Error('WALLET_CHANGED');
  if (now() >= plan.view.expiresAt) throw Error('EXPIRED');
  noPending(plan.view.network, record.address);
  const material = await openBrowserRecord(record, unlock);
  let signed: string;
  try {
    assertBrowserSession(session); unchanged(record.network, raw); guard();
    if (now() >= plan.view.expiresAt) throw Error('EXPIRED');
    const signer = Keypair.fromRawEd25519Seed(material.seed);
    if (signer.publicKey() !== record.address) throw Error('WRONG_WALLET');
    const tx = TransactionBuilder.fromXDR(plan.xdr, NETWORKS[record.network].passphrase);
    if (bytesToHex(tx.hash()) !== plan.hash || tx.signatures.length !== 0) throw Error('INVALID_RESPONSE');
    tx.sign(signer); signed = tx.toXDR();
  } finally { material.seed.fill(0); }
  assertBrowserSession(session); guard();
  let entry: JournalEntry = { kind: plan.view.kind, status: 'pending', hash: plan.hash, network: record.network, source: record.address,
    destination: plan.view.destination, asset: plan.view.asset, amount: plan.view.amount, createdAt: Date.now(),
    xdr: signed, maxTime: plan.maxTime };
  const history = readJournal(record.network, record.address);
  writeJournal(record.network, record.address, [entry, ...history]);
  try { await transactionJSON(record.network, '/transactions', signed); } catch { /* journal lookup, never re-sign */ }
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      assertBrowserSession(session);
      entry = await lookupEntry(entry);
      assertBrowserSession(session);
      if (entry.status !== 'pending') break;
      if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 1500));
    }
  } catch { /* retain durable pending on lock, offline or inconsistent responses */ }
  writeJournal(record.network, record.address, [entry, ...history]);
  return resultOnly(entry);
}
function ordinaryAccount(raw: Record<string, unknown>, address: string) {
  const t = raw.thresholds as Record<string, unknown> | undefined;
  const signers = raw.signers as Record<string, unknown>[] | undefined;
  if (!t || t.low_threshold !== 0 || t.med_threshold !== 0 || t.high_threshold !== 0 || !Array.isArray(signers) ||
      signers.length !== 1 || signers[0].key !== address || signers[0].weight !== 1 ||
      signers[0].type !== 'ed25519_public_key' || typeof raw.sequence !== 'string' || !/^\d{1,19}$/.test(raw.sequence)) throw Error('UNSUPPORTED_ACCOUNT');
}
export const browserWallet: BrowserWalletAPI = {
  available() { try { browserSession(); return browserStorageReady(); } catch { return false; } },
  availabilityError() {
    if (!browserStorageReady()) return 'BROWSER_STORAGE_UNAVAILABLE';
    try { browserSession(); return null; } catch { return 'WALLET_LOCKED'; }
  },
  wallet(network) {
    const session = browserSession(), saved = loadBrowserRecord(walletNetwork(network));
    return saved && saved.record.owner === session.owner ? asPublic(saved.record) : null;
  },
  create(network) {
    return walletExclusive(async () => {
      network = walletNetwork(network);
      const session = browserSession();
      if (loadBrowserRecord(network)) throw Error('WALLET_EXISTS');
      const { record, backup } = await newBrowserRecord(network, session.owner, session.material);
      assertBrowserSession(session);
      saveBrowserRecord(record, null);
      return { ...asPublic(record), backup };
    });
  },
  restore(network, recovery, pin) {
    return walletExclusive(async () => {
      network = walletNetwork(network);
      const session = await freshPIN(pin), previous = loadBrowserRecord(network);
      const { record } = await newBrowserRecord(network, session.owner, pin, recovery);
      assertBrowserSession(session);
      // Restoring a preserved wallet requires its actual recovery material.
      // Never replace an unrelated wallet or adopt it using the same PIN digits.
      if (previous && previous.record.address !== record.address) throw Error('WALLET_EXISTS');
      saveBrowserRecord(record, previous?.raw ?? null);
      return asPublic(record);
    });
  },
  backup(network, pin) {
    return walletExclusive(async () => {
      const session = await freshPIN(pin), { record, raw } = owned(network);
      const material = await openBrowserRecord(record, pin);
      try {
        assertBrowserSession(session); unchanged(network, raw);
        return material.mnemonic ? { kind: 'mnemonic', value: material.mnemonic } :
          { kind: 'secret', value: StrKey.encodeEd25519SecretSeed(material.seed) };
      } finally { material.seed.fill(0); }
    });
  },
  confirmBackup(network) {
    return walletExclusive(async () => {
      const { record, raw, session } = owned(network);
      assertBrowserSession(session);
      saveBrowserRecord({ ...record, backedUp: true }, raw);
    });
  },
  remove(network) {
    return walletExclusive(async () => {
      const { record, raw, session } = owned(network);
      noPending(network, record.address);
      assertBrowserSession(session); unchanged(network, raw);
      localStorage.removeItem(walletStorageKey(network));
      deleteJournal(network, record.address);
    });
  },
  async sync(network) {
    const { record, session } = owned(network);
    const result = await fetchStellarAccount(network, record.address, new AbortController().signal);
    assertBrowserSession(session);
    if (owned(network).record.address !== record.address) throw Error('WALLET_CHANGED');
    return result;
  },
  async prepare(input) {
    const { record, session } = owned(input.network);
    if (publicAccount(input.source) !== record.address) throw Error('WRONG_WALLET');
    if (!record.backedUp) throw Error('BACKUP_REQUIRED');
    noPending(input.network, record.address);
    if (input.memo.type === 'text' && /^QV:[a-f0-9]{20}$/.test(input.memo.value)) {
      const memo = input.memo.value;
      if (readJournal(input.network, record.address).some(e => e.kind === 'payment' && e.status === 'confirmed' &&
          textMemo(TransactionBuilder.fromXDR(e.xdr, NETWORKS[input.network].passphrase)) === memo)) throw Error('REQUEST_ALREADY_PAID');
    }
    const evidence = await fetchPaymentEvidence(input.network, record.address, publicAccount(input.destination), new AbortController().signal);
    assertBrowserSession(session);
    const draft = preparePayment(input, evidence, now());
    return retainPlan({ xdr: draft.xdr, hash: draft.hash, maxTime: draft.maxTime,
      view: { token: randomHex(24), network: draft.network, source: draft.source, destination: draft.destination,
        kind: 'payment', asset: draft.asset, issuer: draft.issuer, amount: draft.amount, fee: decimal(BigInt(draft.feeStroops)),
        memo: draft.memo.type === 'none' ? '' : draft.memo.value, expiresAt: Math.min(now() + 30, evidence.observedAt + 30, draft.maxTime) } });
  },
  async prepareTrustline(network, assetCode) {
    const { record, session } = owned(network);
    if (!record.backedUp) throw Error('BACKUP_REQUIRED');
    const asset = assetsFor(network).find(a => a.code === assetCode);
    if (!asset?.issuer) throw Error('INVALID_ASSET');
    noPending(network, record.address);
    const ctl = new AbortController();
    const evidence = await fetchPaymentEvidence(network, record.address, asset.issuer, ctl.signal);
    assertBrowserSession(session);
    const snapshot = parseAccount(network, record.address, evidence.source, evidence.ledger);
    if (!snapshot.activated) throw Error('SOURCE_NOT_ACTIVE');
    if (snapshot.balances.find(b => b.code === assetCode)?.state !== 'missing-trustline') throw Error('TRUSTLINE_EXISTS');
    const source = evidence.source as Record<string, unknown>, ledger = evidence.ledger as Record<string, unknown>;
    ordinaryAccount(source, record.address);
    const fee = ledger.base_fee_in_stroops, reserve = ledger.base_reserve_in_stroops;
    if (!Number.isSafeInteger(fee) || (fee as number) < 100 || (fee as number) > 10000 ||
        !Number.isSafeInteger(reserve) || (reserve as number) < 1) throw Error('INVALID_RESPONSE');
    const available = snapshot.balances.find(b => b.code === 'XLM')?.available;
    if (!available || stroops(available) < BigInt(fee as number) + BigInt(reserve as number)) throw Error('INSUFFICIENT_XLM');
    const maxTime = now() + 120;
    const tx = new TransactionBuilder(new Account(record.address, source.sequence as string), {
      networkPassphrase: NETWORKS[network].passphrase, fee: String(fee), timebounds: { minTime: Math.max(0, now() - 5), maxTime },
    }).addOperation(Operation.changeTrust({ asset: new Asset(assetCode, asset.issuer), limit: '922337203685.4775807' })).build();
    return retainPlan({ xdr: tx.toXDR(), hash: bytesToHex(tx.hash()), maxTime,
      view: { token: randomHex(24), network, source: record.address, destination: asset.issuer, kind: 'trustline', asset: assetCode,
        issuer: asset.issuer, amount: '0', fee: decimal(BigInt(fee as number)), reserve: decimal(BigInt(reserve as number)),
        memo: '', expiresAt: Math.min(now() + 30, evidence.observedAt + 30) } });
  },
  submit(token, pin) {
    return walletExclusive(async () => {
      const plan = plans.get(token);
      plans.delete(token); // consumed even when PIN or submission fails
      if (!plan) throw Error('REVIEW_REQUIRED');
      const session = await freshPIN(pin);
      return executePlan(plan, session, pin);
    });
  },
  authorizeOffer(connection, input, pin) {
    return walletExclusive(async () => {
      const offer = parseChatPayment(JSON.stringify(input));
      if (!offer || offer.kind !== 'offer' || offer.expiresAt! <= now() || offer.expiresAt! > now() + 300) throw Error('INVALID_OFFER');
      const key = offerKey(connection, offer.id);
      for (const [k, v] of offers) if (v.offer.expiresAt! <= now() || performance.now() >= v.deadline) offers.delete(k);
      if (offers.has(key)) throw Error('OFFER_ALREADY_AUTHORIZED');
      if (offers.size >= 16) throw Error('TOO_MANY_OFFERS');
      const epoch = offerEpoch;
      const revision = offerRevocations.get(key) ?? 0;
      const session = await freshPIN(pin), { record, raw } = owned(offer.network);
      if (record.address !== offer.source || !record.backedUp) throw Error('WRONG_WALLET');
      noPending(offer.network, record.address);
      // Verify that this PIN really opens this wallet, then wipe the seed.
      // Only the existing non-extractable session material is retained.
      const material = await openBrowserRecord(record, pin);
      material.seed.fill(0);
      assertBrowserSession(session); unchanged(offer.network, raw);
      if (typeof document !== 'undefined' && document.hidden) throw Error('WALLET_LOCKED');
      if (epoch !== offerEpoch || revision !== (offerRevocations.get(key) ?? 0) || offer.expiresAt! <= now()) throw Error('EXPIRED');
      offers.set(key, { offer, session, snapshot: raw, spent: false,
        deadline: performance.now() + (offer.expiresAt! - Date.now() / 1000) * 1000 });
    });
  },
  cancelOffer(connection, id) {
    const key = offerKey(connection, id);
    offerRevocations.set(key, (offerRevocations.get(key) ?? 0) + 1); offers.delete(key);
  },
  async acceptOffer(connection, input) {
    const acceptance = parseChatPayment(JSON.stringify(input));
    if (!acceptance || acceptance.kind !== 'accept') throw Error('INVALID_OFFER');
    const key = offerKey(connection, acceptance.id), cap = offers.get(key);
    if (!cap) throw Error('OFFER_REAUTHORIZE_REQUIRED');
    const original = cap.offer;
    if (acceptance.source !== original.source || acceptance.network !== original.network || acceptance.asset !== original.asset ||
        acceptance.amount !== original.amount || acceptance.expiresAt !== original.expiresAt) throw Error('OFFER_MISMATCH');
    if (cap.destination && cap.destination !== acceptance.destination) throw Error('OFFER_MISMATCH');
    if (cap.result) return cap.result;
    const guard = () => {
      assertBrowserSession(cap.session);
      if (offers.get(key) !== cap || performance.now() >= cap.deadline || now() >= original.expiresAt!) throw Error('EXPIRED');
      if (typeof document !== 'undefined' && document.hidden) throw Error('WALLET_LOCKED');
      unchanged(original.network, cap.snapshot);
    };
    guard();
    if (cap.spent) throw Error('OFFER_REAUTHORIZE_REQUIRED');
    cap.spent = true; cap.destination = acceptance.destination;
    cap.result = walletExclusive(async () => {
      guard();
      const view = await browserWallet.prepare({ network: original.network, source: original.source!, destination: acceptance.destination,
        asset: original.asset, amount: original.amount, memo: { type: 'text', value: paymentMemo(original.id) }, activateDestination: false });
      const plan = plans.get(view.token); plans.delete(view.token);
      guard();
      if (!plan || view.kind !== 'payment' || view.network !== original.network || view.source !== original.source ||
          view.destination !== acceptance.destination || view.asset !== original.asset || view.amount !== original.amount ||
          stroops(view.fee) > 10_000n || view.memo !== paymentMemo(original.id)) throw Error('OFFER_MISMATCH');
      plan.view.expiresAt = Math.min(plan.view.expiresAt, original.expiresAt!);
      return executePlan(plan, cap.session, cap.session.material, guard);
    });
    return cap.result;
  },
  pending(network) {
    const { record } = owned(network);
    const pending = readJournal(network, record.address).find(e => e.status === 'pending');
    return pending ? resultOnly(pending) : null;
  },
  activity(network) {
    const { record } = owned(network);
    return readJournal(network, record.address).map(resultOnly);
  },
  reconcile(network) {
    return walletExclusive(async () => {
      const { record, session } = owned(network);
      const entries = readJournal(network, record.address), index = entries.findIndex(e => e.status === 'pending');
      if (index < 0) return null;
      const updated = await reconcileEntry(entries[index]);
      assertBrowserSession(session);
      entries[index] = updated; writeJournal(network, record.address, entries);
      return resultOnly(updated);
    });
  },
};

/** Stage both PIN wraps before changing the app verifier. If interrupted,
 * either old or new app credential still has a valid wallet wrap. */
export async function changeBrowserWalletPIN(oldPIN: string, newPIN: string, commitCredential: () => Promise<void>) {
  const session = browserNormalSession();
  return walletExclusive(async () => {
    assertBrowserNormalSession(session);
    const results: { network: WalletNetwork; payload: string; wrap: BrowserRecord['wraps'][number] }[] = [];
    for (const network of ['testnet', 'mainnet'] as const) {
      const previous = loadBrowserRecord(network);
      if (!previous || previous.record.owner !== session.owner) continue;
      const root = await unwrapRoot(previous.record, oldPIN);
      try {
        const oldWrap = await wrapRoot(previous.record, root, oldPIN);
        const wrap = await wrapRoot(previous.record, root, newPIN);
        assertBrowserNormalSession(session);
        saveBrowserRecord({ ...previous.record, wraps: [oldWrap, wrap] }, previous.raw);
        results.push({ network, payload: previous.record.payload.cipher, wrap });
      } finally { root.fill(0); }
    }
    await commitCredential();
    assertBrowserNormalSession(session);
    for (const stagedRecord of results) {
      const current = loadBrowserRecord(stagedRecord.network);
      if (current?.record.owner === session.owner && current.record.payload.cipher === stagedRecord.payload) {
        saveBrowserRecord({ ...current.record, wraps: [stagedRecord.wrap] }, current.raw);
      }
    }
    await rotateBrowserWalletMaterial(newPIN);
  });
}

/** Receipt text alone is never proof. Explicit lookup verifies the transaction
 * hash, network-specific signature payload, one operation and request memo. */
export async function verifyChatPaymentReceipt(input: ChatPayment): Promise<boolean> {
  const session = browserSession();
  const receipt = parseChatPayment(JSON.stringify(input));
  if (!receipt || receipt.kind !== 'receipt' || !receipt.hash) throw Error('INVALID_PAYMENT_REQUEST');
  await confirmHorizonNetwork(receipt.network); assertBrowserSession(session);
  const raw = await transactionJSON(receipt.network, `/transactions/${receipt.hash}`);
  assertBrowserSession(session);
  if (!raw || raw.hash !== receipt.hash || raw.successful !== true || typeof raw.envelope_xdr !== 'string') return false;
  const tx = TransactionBuilder.fromXDR(raw.envelope_xdr, NETWORKS[receipt.network].passphrase);
  if ('innerTransaction' in tx || bytesToHex(tx.hash()) !== receipt.hash || tx.operations.length !== 1 || tx.memo.type !== 'text') return false;
  if (textMemo(tx) !== paymentMemo(receipt.id)) return false;
  const op = tx.operations[0], asset = assetsFor(receipt.network).find(a => a.code === receipt.asset)!;
  if (op.type === 'createAccount') return receipt.asset === 'XLM' && op.destination === receipt.destination && stroops(op.startingBalance) === stroops(receipt.amount);
  return op.type === 'payment' && op.destination === receipt.destination && stroops(op.amount) === stroops(receipt.amount) &&
    (asset.issuer === null ? op.asset.isNative() : op.asset.getCode() === asset.code && op.asset.getIssuer() === asset.issuer);
}
