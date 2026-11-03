import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { publicAccount, type WalletNetwork } from './stellar';

type NativeWalletSecurity = {
  walletSecurityVersion?(): number;
  walletReadAccess?(): Promise<boolean>;
  walletCancelAuthorization?(): Promise<void>;
  walletCustodyVersion?(): number;
  walletMainnetVersion?(): number;
  walletOpenNative?(mode: string, network: string, english: boolean): Promise<string>;
  walletPaymentVersion?(): number;
  walletExecutePayment?(request: string, english: boolean): Promise<string>;
};
const native = Platform.OS === 'ios'
  ? requireOptionalNativeModule<NativeWalletSecurity>('QyveilRatchetProbe') : null;

/** iOS never falls back to browser custody.
 * iOS needs a positively identified normal native PIN session. No key/seed,
 * cached PIN or JavaScript Boolean can establish that native session. */
export async function assertWalletReadAccess() {
  if (Platform.OS === 'web') return;
  if (Platform.OS !== 'ios' || native?.walletSecurityVersion?.() !== 1 || !native.walletReadAccess || !native.walletCancelAuthorization) {
    throw Error('NATIVE_REQUIRED');
  }
  if (await native.walletReadAccess() !== true) throw Error('WALLET_LOCKED');
}

export type NativeWalletPaymentRequest =
  | { action: 'payment'; network: WalletNetwork; source: string; destination: string; asset: 'XLM' | 'USDC' | 'EURC';
      amount: string; memo: { type: 'none' | 'text' | 'id'; value?: string }; activate: boolean }
  | { action: 'trustline'; network: WalletNetwork; source: string; asset: 'USDC' | 'EURC' };
export type NativeWalletPaymentResult = {
  status: 'confirmed' | 'pending' | 'failed'; hash: string; network: WalletNetwork; source: string;
};

export function walletPaymentAvailable(network: WalletNetwork = 'testnet'): boolean {
  try {
    return walletNetworkAvailable(network) && native?.walletPaymentVersion?.() === 1 &&
      typeof native.walletExecutePayment === 'function';
  } catch { return false; }
}

/** Public intent only; the native implementation must reconstruct, review,
 * authorize and journal it. An older binary cannot silently fall back to JS. */
export async function executeNativeWalletPayment(
  request: NativeWalletPaymentRequest, english: boolean,
): Promise<NativeWalletPaymentResult> {
  if (!walletPaymentAvailable(request.network)) throw Error('NATIVE_REQUIRED');
  const keys = Object.keys(request).sort().join(',');
  if (request.action === 'payment') {
    if (keys !== 'action,activate,amount,asset,destination,memo,network,source' ||
        !['XLM', 'USDC', 'EURC'].includes(request.asset) || typeof request.activate !== 'boolean' ||
        typeof request.amount !== 'string' || request.amount.length > 20 ||
        !/^(0|[1-9]\d*)(\.\d{1,7})?$/.test(request.amount)) throw Error('WALLET_REJECTED');
    publicAccount(request.destination);
    const memoKeys = Object.keys(request.memo).sort().join(',');
    if (request.memo.type === 'none' ? memoKeys !== 'type' :
        !['text', 'id'].includes(request.memo.type) || memoKeys !== 'type,value' ||
        typeof request.memo.value !== 'string' || request.memo.value.length > 28) throw Error('WALLET_REJECTED');
  } else if (request.action !== 'trustline' || keys !== 'action,asset,network,source' ||
      !['USDC', 'EURC'].includes(request.asset)) throw Error('WALLET_REJECTED');
  const source = publicAccount(request.source);
  await assertWalletReadAccess();
  try {
    const raw = await native!.walletExecutePayment!(JSON.stringify(request), english);
    if (typeof raw !== 'string' || raw.length > 2048) throw Error('WALLET_REJECTED');
    const result = JSON.parse(raw) as NativeWalletPaymentResult;
    if (!result || Object.keys(result).sort().join(',') !== 'hash,network,source,status' ||
        !['confirmed', 'pending', 'failed'].includes(result.status) ||
        typeof result.hash !== 'string' || !/^[0-9a-f]{64}$/.test(result.hash) ||
        result.network !== request.network || result.source !== source) throw Error('WALLET_REJECTED');
    return result;
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
    throw Error(['WALLET_REJECTED', 'WALLET_CANCELLED', 'WALLET_LOCKED', 'WALLET_CAPTURE_REQUIRED',
      'WALLET_PAYMENT_NETWORK', 'WALLET_PAYMENT_PENDING', 'WALLET_PAYMENT_ACCOUNT',
      'WALLET_PAYMENT_FUNDS', 'WALLET_PAYMENT_TRUSTLINE', 'WALLET_PAYMENT_STALE'].includes(code)
      ? code : 'WALLET_REJECTED');
  }
}

export async function revokeNativeWalletAuthorization() {
  // Old binaries and the browser cannot have created a native wallet grant.
  if (!native || native.walletSecurityVersion?.() !== 1) return;
  if (!native.walletCancelAuthorization) throw Error('NATIVE_REQUIRED');
  await native.walletCancelAuthorization();
}

export function walletCustodyAvailable(): boolean {
  try {
    return Platform.OS === 'ios' && native?.walletSecurityVersion?.() === 1 &&
      native?.walletCustodyVersion?.() === 3 && typeof native.walletOpenNative === 'function' &&
      typeof native.walletReadAccess === 'function' && typeof native.walletCancelAuthorization === 'function';
  } catch {
    return false; // A broken/partial capability is unavailable, never a web fallback.
  }
}

export function walletNetworkAvailable(network: WalletNetwork): boolean {
  try {
    return walletCustodyAvailable() &&
      (network === 'testnet' || (network === 'mainnet' && native?.walletMainnetVersion?.() === 1));
  } catch { return false; }
}

/** Never accepts or returns a PIN, mnemonic, seed, root or private key.
 * Mainnet requires an explicit capability; older binaries stay Testnet-only. */
export async function openNativeWallet(
  mode: 'create' | 'address' | 'backup' | 'restore' | 'delete', network: WalletNetwork, english: boolean,
): Promise<string> {
  if (!walletCustodyAvailable()) throw Error('NATIVE_REQUIRED');
  if (!walletNetworkAvailable(network) || !['create', 'address', 'backup', 'restore', 'delete'].includes(mode)) throw Error('WALLET_REJECTED');
  await assertWalletReadAccess();
  try {
    return publicAccount(await native!.walletOpenNative!(mode, network, english));
  } catch (error) {
    const allowed = ['WALLET_REJECTED', 'WALLET_EXISTS', 'WALLET_NOT_FOUND', 'WALLET_CAPTURE_REQUIRED', 'WALLET_CANCELLED',
      'WALLET_RECOVERY_MISMATCH', 'WALLET_RECOVERY_UNAVAILABLE'];
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
    throw Error(allowed.includes(code) ? code : 'WALLET_REJECTED');
  }
}
