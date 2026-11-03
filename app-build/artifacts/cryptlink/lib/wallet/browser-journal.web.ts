import { TransactionBuilder } from '@stellar/stellar-sdk/base';
import { NETWORKS, walletNetwork, publicAccount, type WalletNetwork } from './stellar';
import { boundedText } from './horizon';
import type { BrowserPaymentResult } from './browser-wallet-types';

export type JournalEntry = BrowserPaymentResult & { xdr: string; maxTime: number };
const storageKey = (network: WalletNetwork, address: string) =>
  `qyveil.browser-wallet.journal.v1.${walletNetwork(network)}.${publicAccount(address)}`;
export function readJournal(network: WalletNetwork, address: string): JournalEntry[] {
  const raw = localStorage.getItem(storageKey(network, address));
  if (raw === null) return [];
  try {
    if (raw.length > 131072) throw Error();
    const entries = JSON.parse(raw) as JournalEntry[];
    if (!Array.isArray(entries) || entries.length > 20) throw Error();
    for (const e of entries) {
      if (e.network !== network || e.source !== address || !/^[a-f0-9]{64}$/.test(e.hash) ||
          !['payment', 'trustline'].includes(e.kind) ||
          !['pending', 'confirmed', 'failed'].includes(e.status) || typeof e.xdr !== 'string' || e.xdr.length > 8192 ||
          !Number.isSafeInteger(e.maxTime) || !Number.isSafeInteger(e.createdAt)) throw Error();
      publicAccount(e.destination);
    }
    return entries;
  } catch { throw Error('INVALID_WALLET_STORAGE'); }
}
export function writeJournal(network: WalletNetwork, address: string, entries: JournalEntry[]) {
  localStorage.setItem(storageKey(network, address), JSON.stringify(entries.slice(0, 20)));
}
export function deleteJournal(network: WalletNetwork, address: string) {
  localStorage.removeItem(storageKey(network, address));
}
/** Fixed HTTPS origins and paths only; never follows links returned by Horizon.
 * The only POST path is the user's already reviewed/signed transaction. */
export async function transactionJSON(network: WalletNetwork, path: string, xdr?: string) {
  walletNetwork(network);
  if (!/^\/(?:$|transactions(?:\/[a-f0-9]{64})?$|ledgers\?order=desc&limit=1$)/.test(path) ||
      (xdr !== undefined && path !== '/transactions')) throw Error('INVALID_RESPONSE');
  const ctl = new AbortController(), timeout = setTimeout(() => ctl.abort(), 20000);
  try {
    const response = await fetch(NETWORKS[network].horizon + path, {
      method: xdr === undefined ? 'GET' : 'POST', credentials: 'omit', redirect: 'error', signal: ctl.signal,
      headers: xdr === undefined ? { Accept: 'application/json' } :
        { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      ...(xdr === undefined ? {} : { body: new URLSearchParams({ tx: xdr }).toString() }),
    });
    if (response.status === 404 && /^\/transactions\/[a-f0-9]{64}$/.test(path)) return null;
    if (!response.ok) throw Error(xdr === undefined ? 'NETWORK' : 'SUBMISSION_UNCERTAIN');
    try { return JSON.parse(await boundedText(response, 262144, ctl.signal)) as Record<string, unknown>; }
    catch { throw Error('INVALID_RESPONSE'); }
  } finally { clearTimeout(timeout); }
}
export async function confirmHorizonNetwork(network: WalletNetwork) {
  const root = await transactionJSON(network, '/');
  if (!root || root.network_passphrase !== NETWORKS[network].passphrase) throw Error('WRONG_NETWORK');
}
export async function lookupEntry(entry: JournalEntry): Promise<JournalEntry> {
  const tx = await transactionJSON(entry.network, `/transactions/${entry.hash}`);
  if (tx === null) return entry;
  if (tx.hash !== entry.hash || typeof tx.successful !== 'boolean' || typeof tx.envelope_xdr !== 'string') throw Error('INVALID_RESPONSE');
  const decoded = TransactionBuilder.fromXDR(tx.envelope_xdr, NETWORKS[entry.network].passphrase);
  if (Array.from(decoded.hash(), b => b.toString(16).padStart(2, '0')).join('') !== entry.hash ||
      decoded.toXDR() !== entry.xdr) throw Error('INVALID_RESPONSE');
  return { ...entry, status: tx.successful ? 'confirmed' : 'failed' };
}
export async function reconcileEntry(entry: JournalEntry): Promise<JournalEntry> {
  await confirmHorizonNetwork(entry.network);
  const lookedUp = await lookupEntry(entry);
  if (lookedUp.status !== 'pending' || Math.floor(Date.now() / 1000) <= entry.maxTime) return lookedUp;
  // Only a history ledger past the transaction's time bound plus a subsequent
  // hash lookup can release an expired unknown submission. Never re-submit it.
  const page = await transactionJSON(entry.network, '/ledgers?order=desc&limit=1');
  const records = (page?._embedded as { records?: { closed_at?: string }[] } | undefined)?.records;
  if (!Array.isArray(records) || records.length !== 1 || typeof records[0].closed_at !== 'string') throw Error('INVALID_RESPONSE');
  const closedAt = Date.parse(records[0].closed_at) / 1000;
  if (!Number.isFinite(closedAt) || closedAt > Date.now() / 1000 + 10 || closedAt <= entry.maxTime) return lookedUp;
  const afterLedger = await lookupEntry(entry);
  return afterLedger.status === 'pending' ? { ...entry, status: 'failed' } : afterLedger;
}
