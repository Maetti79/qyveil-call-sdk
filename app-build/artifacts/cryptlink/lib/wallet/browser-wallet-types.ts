import type { WalletNetwork, AssetCode } from './stellar';
import type { AccountSnapshot } from './horizon';
import type { PaymentInput } from './payment';
import type { ChatPayment } from './chat-payment';

export type BrowserWalletPublic = { address: string; network: WalletNetwork; backedUp: boolean };
export type BrowserBackup = { kind: 'mnemonic' | 'secret'; value: string };
export type BrowserPrepared = {
  token: string; network: WalletNetwork; source: string; destination: string;
  kind: 'payment' | 'trustline'; asset: AssetCode; amount: string; fee: string;
  memo: string; issuer: string | null; expiresAt: number; reserve?: string;
};
export type BrowserPaymentResult = {
  kind: 'payment' | 'trustline';
  status: 'confirmed' | 'pending' | 'failed'; hash: string;
  network: WalletNetwork; source: string; destination: string; asset: AssetCode;
  amount: string; createdAt: number;
};
export interface BrowserWalletAPI {
  available(): boolean;
  availabilityError(): 'WALLET_LOCKED' | 'BROWSER_STORAGE_UNAVAILABLE' | null;
  wallet(network: WalletNetwork): BrowserWalletPublic | null;
  create(network: WalletNetwork): Promise<BrowserWalletPublic & { backup: BrowserBackup }>;
  restore(network: WalletNetwork, recovery: string, pin: string): Promise<BrowserWalletPublic>;
  backup(network: WalletNetwork, pin: string): Promise<BrowserBackup>;
  confirmBackup(network: WalletNetwork): Promise<void>;
  remove(network: WalletNetwork): Promise<void>;
  sync(network: WalletNetwork): Promise<AccountSnapshot>;
  prepare(input: PaymentInput): Promise<BrowserPrepared>;
  prepareTrustline(network: WalletNetwork, asset: 'USDC' | 'EURC'): Promise<BrowserPrepared>;
  submit(token: string, pin: string): Promise<BrowserPaymentResult>;
  authorizeOffer(connection: string, offer: ChatPayment, pin: string): Promise<void>;
  cancelOffer(connection: string, id: string): void;
  acceptOffer(connection: string, acceptance: ChatPayment): Promise<BrowserPaymentResult>;
  pending(network: WalletNetwork): BrowserPaymentResult | null;
  activity(network: WalletNetwork): BrowserPaymentResult[];
  reconcile(network: WalletNetwork): Promise<BrowserPaymentResult | null>;
}
