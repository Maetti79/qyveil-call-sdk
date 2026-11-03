import { decimal, stroops } from './amount';
import { stellarJSON, type Fetcher } from './horizon';
import { assetsFor, NETWORKS, publicAccount, walletNetwork, type AssetCode, type WalletNetwork } from './stellar';

export type WalletTransfer = {
  id: string; hash: string; createdAt: string; amount: string;
  direction: 'incoming' | 'outgoing' | 'self'; counterparty: string;
};
export type HistoryPage = { transfers: WalletTransfer[]; cursor: string | null };
const token = (v: unknown): v is string => typeof v === 'string' && /^[0-9]{1,30}$/.test(v);
const object = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw Error('INVALID_RESPONSE');
  return v as Record<string, unknown>;
};

/** Payments, account funding and path-payment movements, not fees or all ledger effects.
 * Match the configured issuer as well as the code; a same-name token is not USDC/EURC.
 * Never follow provider-supplied pagination URLs. */
export function parseHistoryPage(network: WalletNetwork, address: string, code: AssetCode, raw: unknown, cursor: string | null = null): HistoryPage {
  address = publicAccount(address);
  const asset = assetsFor(network).find(a => a.code === code);
  if (!asset || (cursor !== null && !token(cursor))) throw Error('INVALID_RESPONSE');
  if (raw === null) return { transfers: [], cursor: null }; // Unfunded account.
  const records = object(object(raw)._embedded).records;
  if (!Array.isArray(records) || records.length > 50) throw Error('INVALID_RESPONSE');
  const transfers: WalletTransfer[] = [];
  let previous = cursor;
  const matches = (r: Record<string, unknown>, prefix = '') => asset.issuer === null
    ? r[`${prefix}asset_type`] === 'native'
    : r[`${prefix}asset_code`] === asset.code && r[`${prefix}asset_issuer`] === asset.issuer
      && (r[`${prefix}asset_type`] === 'credit_alphanum4' || r[`${prefix}asset_type`] === 'credit_alphanum12');
  for (const value of records) {
    const r = object(value), paging = r.paging_token;
    if (!token(paging) || (previous !== null && BigInt(paging) >= BigInt(previous))) throw Error('INVALID_RESPONSE');
    previous = paging;
    if (r.transaction_successful === false) continue;
    if (r.transaction_successful !== undefined && r.transaction_successful !== true) throw Error('INVALID_RESPONSE');
    const funding = r.type === 'create_account';
    const path = r.type === 'path_payment_strict_send' || r.type === 'path_payment_strict_receive';
    if (!funding && !path && r.type !== 'payment') continue;
    const from = publicAccount(String(funding ? r.funder : r.from));
    const to = publicAccount(String(funding ? r.account : r.to));
    const debit = from === address && (funding ? code === 'XLM' : matches(r, path ? 'source_' : ''));
    const credit = to === address && (funding ? code === 'XLM' : matches(r));
    if (!debit && !credit) continue;
    if (typeof r.transaction_hash !== 'string' || !/^[a-f0-9]{64}$/.test(r.transaction_hash) ||
        typeof r.created_at !== 'string' || r.created_at.length > 40 ||
        !/^\d{4}-\d{2}-\d{2}T.*Z$/.test(r.created_at) || !Number.isFinite(Date.parse(r.created_at))) throw Error('INVALID_RESPONSE');
    const money = (v: unknown) => decimal(stroops(v as string));
    const incoming = credit ? money(funding ? r.starting_balance : r.amount) : '';
    const outgoing = debit ? money(funding ? r.starting_balance : path ? r.source_amount : r.amount) : '';
    const common = { hash: r.transaction_hash, createdAt: r.created_at };
    if (debit && credit && incoming === outgoing) {
      transfers.push({ ...common, id: `${paging}:self`, amount: incoming, direction: 'self', counterparty: address });
    } else {
      if (debit) transfers.push({ ...common, id: `${paging}:out`, amount: outgoing, direction: 'outgoing', counterparty: to });
      if (credit) transfers.push({ ...common, id: `${paging}:in`, amount: incoming, direction: 'incoming', counterparty: from });
    }
  }
  return { transfers, cursor: records.length === 50 ? previous : null };
}

export async function fetchHistoryPage(network: WalletNetwork, address: string, code: AssetCode,
  signal: AbortSignal, cursor: string | null = null, fetcher: Fetcher = fetch): Promise<HistoryPage> {
  network = walletNetwork(network); address = publicAccount(address);
  if (!assetsFor(network).some(a => a.code === code) || (cursor !== null && !token(cursor))) throw Error('INVALID_RESPONSE');
  const root = object(await stellarJSON(network, fetcher, '/', signal));
  if (root.network_passphrase !== NETWORKS[network].passphrase) throw Error('WRONG_NETWORK');
  const path = `/accounts/${address}/payments?order=desc&limit=50&include_failed=false${cursor === null ? '' : `&cursor=${cursor}`}`;
  return parseHistoryPage(network, address, code, await stellarJSON(network, fetcher, path, signal, true), cursor);
}
