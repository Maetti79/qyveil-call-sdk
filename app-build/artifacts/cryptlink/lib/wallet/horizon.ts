import { decimal, nonnegative, stroops } from './amount';
import { publicAccount, assetsFor, NETWORKS, walletNetwork, type WalletNetwork, type AssetCode } from './stellar';

export type WalletError = 'INVALID_ADDRESS' | 'NETWORK' | 'WRONG_NETWORK' | 'INVALID_RESPONSE' | 'NATIVE_REQUIRED' | 'WALLET_LOCKED';
export type Balance = {
  code: AssetCode; total: string | null; available: string | null;
  capacity: string | null; state: 'ready' | 'missing-trustline' | 'unauthorized' | 'limit-reached';
};
export type AccountSnapshot = {
  address: string; network: WalletNetwork; activated: boolean; balances: Balance[]; reserve: string; ledger: number;
};
type ObjectValue = Record<string, unknown>;
function object(value: unknown): ObjectValue {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('INVALID_RESPONSE');
  return value as ObjectValue;
}
function count(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0 || (value as number) > 2_147_483_647) throw Error('INVALID_RESPONSE');
  return value as number;
}
function money(value: unknown) {
  try { return stroops(value); } catch { throw Error('INVALID_RESPONSE'); }
}
/** Pure strict parsing; Horizon is a third-party view, not a light-client proof. */
export function parseAccount(network: WalletNetwork, address: string, raw: unknown, ledgerRaw: unknown): AccountSnapshot {
  network = walletNetwork(network);
  publicAccount(address);
  const ledger = object(ledgerRaw);
  const sequence = count(ledger.sequence);
  const baseReserve = BigInt(count(ledger.base_reserve_in_stroops));
  if (!baseReserve) throw Error('INVALID_RESPONSE');
  if (raw === null) return {
    address, network, activated: false, ledger: sequence, reserve: decimal(baseReserve * 2n),
    balances: assetsFor(network).map(asset => ({
      code: asset.code, total: null, available: null, capacity: null,
      state: asset.code === 'XLM' ? 'ready' : 'missing-trustline',
    })),
  };
  const account = object(raw);
  if (account.account_id !== address || !Array.isArray(account.balances) ||
      account.balances.length > 1000 || count(account.last_modified_ledger) > sequence) throw Error('INVALID_RESPONSE');
  const entries = count(account.subentry_count);
  const sponsoring = count(account.num_sponsoring), sponsored = count(account.num_sponsored);
  const units = 2 + entries + sponsoring - sponsored;
  if (units < 0) throw Error('INVALID_RESPONSE');
  const reserve = BigInt(units) * baseReserve;
  const rows = account.balances.map(object);
  const balances = assetsFor(network).map(asset => {
    const matches = rows.filter(row => asset.issuer === null ? row.asset_type === 'native' :
      row.asset_type === 'credit_alphanum4' && row.asset_code === asset.code && row.asset_issuer === asset.issuer);
    if (matches.length > 1 || (asset.issuer === null && matches.length !== 1)) throw Error('INVALID_RESPONSE');
    const row = matches[0];
    if (!row) return { code: asset.code, total: null, available: null, capacity: null, state: 'missing-trustline' as const };
    const total = money(row.balance), selling = money(row.selling_liabilities), buying = money(row.buying_liabilities);
    const capacity = asset.issuer === null ? null : nonnegative(money(row.limit) - total - buying);
    if (asset.issuer !== null && typeof row.is_authorized !== 'boolean') throw Error('INVALID_RESPONSE');
    const authorized = asset.issuer === null || row.is_authorized === true;
    return {
      code: asset.code, total: decimal(total),
      available: authorized ? decimal(nonnegative(total - selling - (asset.issuer === null ? reserve : 0n))) : null,
      capacity: capacity === null ? null : decimal(capacity),
      state: !authorized ? 'unauthorized' as const : capacity === 0n ? 'limit-reached' as const : 'ready' as const,
    };
  });
  return { address, network, activated: true, balances, reserve: decimal(reserve), ledger: sequence };
}

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;
const SMALL_RESPONSE_BYTES = 256 * 1024;
// Accounts with hundreds of trustlines legitimately exceed 256 KiB.
const ACCOUNT_RESPONSE_BYTES = 2 * 1024 * 1024;

export async function boundedText(response: Response, limit: number, signal: AbortSignal): Promise<string> {
  // Web fetch supports incremental reads: stop an oversized body as it arrives.
  if (response.body?.getReader && typeof TextDecoder !== 'undefined') {
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const parts: string[] = [];
    let bytes = 0;
    try {
      for (;;) {
        if (signal.aborted) throw Error('CANCELLED');
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > limit) throw Error('INVALID_RESPONSE');
        parts.push(decoder.decode(chunk.value, { stream: true }));
      }
      if (signal.aborted) throw Error('CANCELLED');
      parts.push(decoder.decode());
      return parts.join('');
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    } finally { reader.releaseLock(); }
  }
  // React Native fetch may not expose a ReadableStream. Preserve that path,
  // checking the decoded UTF-8 size rather than only UTF-16 string length.
  const text = await response.text();
  if (signal.aborted) throw Error('CANCELLED');
  if (text.length > limit) throw Error('INVALID_RESPONSE');
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i), next = text.charCodeAt(i + 1);
    const pair = c >= 0xd800 && c <= 0xdbff && next >= 0xdc00 && next <= 0xdfff;
    bytes += c < 0x80 ? 1 : c < 0x800 ? 2 : pair ? 4 : 3;
    if (pair) i++;
    if (bytes > limit) throw Error('INVALID_RESPONSE');
  }
  return text;
}
export async function stellarJSON(network: WalletNetwork, fetcher: Fetcher, path: string, signal: AbortSignal, allowMissing = false) {
  network = walletNetwork(network);
  if (!/^\/(?:$|accounts\/G[A-Z2-7]{55}(?:\/payments\?order=desc&limit=50&include_failed=false(?:&cursor=[0-9]{1,30})?)?$|ledgers\?order=desc&limit=1$)/.test(path)) throw Error('INVALID_RESPONSE');
  if (signal.aborted) throw Error('CANCELLED');
  const response = await fetcher(`${NETWORKS[network].horizon}${path}`, {
    signal, method: 'GET', credentials: 'omit', redirect: 'error',
    headers: { Accept: 'application/json' },
  });
  if (allowMissing && response.status === 404) return null;
  if (!response.ok) throw Error('NETWORK');
  const limit = path.startsWith('/accounts/') ? ACCOUNT_RESPONSE_BYTES : SMALL_RESPONSE_BYTES;
  const size = response.headers.get('content-length');
  if (size !== null && (!/^[0-9]{1,9}$/.test(size) || Number(size) > limit)) {
    await response.body?.cancel().catch(() => {});
    throw Error('INVALID_RESPONSE');
  }
  const text = await boundedText(response, limit, signal);
  try { return JSON.parse(text) as unknown; } catch { throw Error('INVALID_RESPONSE'); }
}
/** No backend proxy, wallet secrets, background polling, writes, faucets or
 * transaction submissions. The user explicitly consents before the hook calls this. */
export async function fetchStellarAccount(network: WalletNetwork, address: string, signal: AbortSignal, fetcher: Fetcher = fetch): Promise<AccountSnapshot> {
  network = walletNetwork(network);
  address = publicAccount(address);
  const root = object(await stellarJSON(network, fetcher, '/', signal));
  if (root.network_passphrase !== NETWORKS[network].passphrase) throw Error('WRONG_NETWORK');
  const account = await stellarJSON(network, fetcher, `/accounts/${address}`, signal, true);
  // Read the ledger last so the account cannot be newer than the reserve view.
  const page = object(await stellarJSON(network, fetcher, '/ledgers?order=desc&limit=1', signal));
  const embedded = object(page._embedded);
  if (!Array.isArray(embedded.records) || embedded.records.length !== 1) throw Error('INVALID_RESPONSE');
  return parseAccount(network, address, account, embedded.records[0]);
}
