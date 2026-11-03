import { NETWORKS, publicAccount, walletNetwork, type WalletNetwork } from './stellar';
import { stellarJSON, type Fetcher } from './horizon';
import type { PaymentEvidence } from './payment';

const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('INVALID_RESPONSE');
  return value as Record<string, unknown>;
};
/** Call ONLY after explicit recipient-query consent and native read access.
 * Fixed origins, GET only, no key, POST, faucet, submission or automatic poll.
 * Any request failure aborts preparation; only an actual account 404 is null.
 */
export async function fetchPaymentEvidence(
  network: WalletNetwork, source: string, destination: string,
  signal: AbortSignal, fetcher: Fetcher = fetch,
): Promise<PaymentEvidence> {
  network = walletNetwork(network);
  source = publicAccount(source); destination = publicAccount(destination);
  const started = Math.floor(Date.now() / 1000);
  const root = object(await stellarJSON(network, fetcher, '/', signal));
  if (root.network_passphrase !== NETWORKS[network].passphrase) throw Error('WRONG_NETWORK');
  const sender = await stellarJSON(network, fetcher, `/accounts/${source}`, signal);
  const recipient = await stellarJSON(network, fetcher, `/accounts/${destination}`, signal, true);
  const page = object(await stellarJSON(network, fetcher, '/ledgers?order=desc&limit=1', signal));
  const embedded = object(page._embedded);
  if (!Array.isArray(embedded.records) || embedded.records.length !== 1) throw Error('INVALID_RESPONSE');
  const ledger = object(embedded.records[0]);
  if (typeof ledger.closed_at !== 'string' || !Number.isFinite(Date.parse(ledger.closed_at))) throw Error('INVALID_RESPONSE');
  const now = Math.floor(Date.now() / 1000), closedAt = Math.floor(Date.parse(ledger.closed_at) / 1000);
  if (signal.aborted) throw Error('CANCELLED');
  if (now < started || now - started > 30 || closedAt > now + 10 || now - closedAt > 60) throw Error('STALE_ACCOUNT');
  // Use the query START, not completion, so a slow request never refreshes
  // already stale source-account evidence.
  return { source: sender, destination: recipient, ledger, observedAt: started };
}
