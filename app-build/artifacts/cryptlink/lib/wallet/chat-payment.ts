import { publicAccount, walletNetwork, type WalletNetwork, type AssetCode } from './stellar';
import { stroops, decimal } from './amount';
export type ChatPayment = {
  domain: 'qyveil-stellar-payment-v1'; kind: 'request' | 'offer' | 'accept' | 'receipt'; id: string;
  network: WalletNetwork; destination: string; asset: AssetCode; amount: string; hash?: string;
  source?: string; expiresAt?: number;
};
export const paymentMemo = (id: string) => `QV:${id.slice(0, 20)}`;
export function parseChatPayment(text: string): ChatPayment | null {
  if (text.length > 700 || !text.startsWith('{')) return null;
  try {
    const p = JSON.parse(text) as ChatPayment;
    if (!p || typeof p !== 'object' || p.domain !== 'qyveil-stellar-payment-v1' ||
        !['request', 'offer', 'accept', 'receipt'].includes(p.kind) || typeof p.id !== 'string' || !/^[a-f0-9]{32}$/.test(p.id) ||
        !['XLM', 'USDC', 'EURC'].includes(p.asset) || typeof p.amount !== 'string' || stroops(p.amount) <= 0n) return null;
    walletNetwork(p.network);
    const offer = p.kind === 'offer' || p.kind === 'accept';
    if (p.kind === 'offer') { if (p.destination !== '') return null; }
    else publicAccount(p.destination);
    if (offer) {
      if (typeof p.source !== 'string') return null;
      publicAccount(p.source);
      if (!Number.isSafeInteger(p.expiresAt) || p.expiresAt! <= 0 || p.expiresAt! > 4_102_444_800) return null;
      if (p.kind === 'accept' && p.source === p.destination) return null;
    }
    const allowed = ['domain', 'kind', 'id', 'network', 'destination', 'asset', 'amount',
      ...(offer ? ['source', 'expiresAt'] : []), ...(p.kind === 'receipt' ? ['hash'] : [])].sort().join(',');
    if (Object.keys(p).sort().join(',') !== allowed || (p.kind === 'receipt' && (typeof p.hash !== 'string' || !/^[a-f0-9]{64}$/.test(p.hash)))) return null;
    return { ...p, amount: decimal(stroops(p.amount)) };
  } catch { return null; }
}
export function encodeChatPayment(p: ChatPayment): string {
  const text = JSON.stringify(p);
  if (!parseChatPayment(text)) throw Error('INVALID_PAYMENT_REQUEST');
  return text;
}
