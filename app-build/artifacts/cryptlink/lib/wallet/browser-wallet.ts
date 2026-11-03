// Native platforms must never fall back to browser custody.
import type { BrowserWalletAPI } from './browser-wallet-types';
export type * from './browser-wallet-types';
const denied = (): never => { throw Error('BROWSER_ONLY'); };
export const browserWallet: BrowserWalletAPI = {
  available: () => false, availabilityError: () => 'BROWSER_STORAGE_UNAVAILABLE', wallet: denied, create: denied, restore: denied, backup: denied,
  confirmBackup: denied, remove: denied, sync: denied, prepare: denied,
  prepareTrustline: denied, submit: denied, pending: denied, activity: denied, reconcile: denied,
  authorizeOffer: denied, cancelOffer: denied, acceptOffer: denied,
};
export async function changeBrowserWalletPIN(_oldPIN: string, _newPIN: string, _commit: () => Promise<void>): Promise<void> { throw Error('NATIVE_REQUIRED'); }
export async function verifyChatPaymentReceipt(_input: import('./chat-payment').ChatPayment): Promise<boolean> { return denied(); }
