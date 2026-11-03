import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { requireOptionalNativeModule } from 'expo';
import { useVault } from '@/providers/VaultProvider';
import { useLanguage } from '@/providers/LanguageProvider';
import { useWalletAvailability } from '@/hooks/useWalletAvailability';
import { browserWallet, verifyChatPaymentReceipt } from './browser-wallet';
import type { BrowserPaymentResult, BrowserWalletPublic } from './browser-wallet-types';
import { assertWalletReadAccess, openNativeWallet, walletPaymentAvailable } from './native-security';
import { encodeChatPayment, parseChatPayment, paymentMemo, type ChatPayment } from './chat-payment';
import { sendChatPayment } from '@/components/wallet/chat-payment-draft';
import { assetsFor, NETWORKS, publicAccount, walletNetwork, type WalletNetwork } from './stellar';
import { stellarJSON } from './horizon';
import { stroops } from './amount';
import { walletError } from '@/components/wallet/browser-wallet-ui';

type ChatBridge = {
  walletChatVersion?(): number;
  walletChatScope?(connection: string | null, network: string): Promise<void>;
  walletChatAuthorize?(raw: string, english: boolean): Promise<boolean>;
  walletChatAccept?(raw: string, english: boolean): Promise<string>;
  walletChatPay?(raw: string, english: boolean): Promise<string>;
  walletChatCancel?(connection: string, id: string): Promise<void>;
};
const native = Platform.OS === 'ios' ? requireOptionalNativeModule<ChatBridge>('QyveilRatchetProbe') : null;
let scope: { connection: string; network: WalletNetwork; ready: Promise<void> } | null = null;
const acceptanceRuns = new WeakMap<object, Map<string, Promise<BrowserPaymentResult>>>();
const receiptRuns = new Map<string, Promise<void>>();

export function chatOfferAvailable(network: WalletNetwork) {
  if (Platform.OS === 'web') return browserWallet.available();
  return walletPaymentAvailable(network) && native?.walletChatVersion?.() === 1 &&
    typeof native.walletChatScope === 'function' && typeof native.walletChatAuthorize === 'function' &&
    typeof native.walletChatAccept === 'function' && typeof native.walletChatPay === 'function' &&
    typeof native.walletChatCancel === 'function';
}

/** One open conversation owns the native grant scope, not individual cards. */
export function useNativeChatScope(connection: string | null, network: WalletNetwork, enabled: boolean) {
  useFocusEffect(useCallback(() => {
    if (Platform.OS !== 'ios' || !native?.walletChatScope) return;
    let current = enabled && connection && chatOfferAvailable(network)
      ? { connection, network, ready: Promise.resolve() } : null;
    scope = current;
    const update = native.walletChatScope(current?.connection ?? null, network);
    if (current) current.ready = update;
    void update.catch(() => { if (scope === current) scope = null; });
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        if (current && scope === null) {
          const resumed = { connection: current.connection, network, ready: Promise.resolve() };
          resumed.ready = native.walletChatScope!(resumed.connection, network);
          scope = current = resumed;
          void resumed.ready.catch(() => { if (scope === resumed) scope = null; });
        }
        return;
      }
      if (scope === current) scope = null;
      void native.walletChatScope!(null, network).catch(() => {});
    });
    return () => {
      subscription.remove();
      if (scope === current) scope = null;
      void native.walletChatScope!(null, network).catch(() => {});
    };
  }, [connection, network, enabled]));
}

export function useChatWallet(network: WalletNetwork) {
  const enabled = useWalletAvailability();
  const { settings } = useVault();
  const { language } = useLanguage();
  const [loaded, setLoaded] = useState<{ network: WalletNetwork; own: BrowserWalletPublic | null; error: string | null } | null>(null);
  const epoch = useRef(0);
  const eligible = enabled && walletNetwork(settings.walletNetwork) === network;
  const available = eligible && chatOfferAvailable(network);
  useFocusEffect(useCallback(() => {
    const generation = ++epoch.current;
    if (Platform.OS === 'web' || !available) return;
    setLoaded(null);
    void openNativeWallet('address', network, language === 'en').then(address => {
      if (epoch.current === generation) setLoaded({ network, own: { address, network, backedUp: true }, error: null });
    }, error => {
      if (epoch.current === generation) setLoaded({
        network, own: null, error: error instanceof Error && error.message === 'WALLET_NOT_FOUND' ? null : walletError(error, language === 'en'),
      });
    });
    return () => { epoch.current++; };
  }, [available, network, language]));
  if (Platform.OS === 'web') {
    let own: BrowserWalletPublic | null = null;
    try { if (available) own = browserWallet.wallet(network); } catch { /* unavailable normal session */ }
    return { own, available, ready: true, error: null };
  }
  const current = available && loaded?.network === network ? loaded : null;
  return { own: current?.own ?? null, available, ready: !available || !!current, error: current?.error ?? null };
}

function payment(input: ChatPayment, kind: ChatPayment['kind']) {
  const parsed = parseChatPayment(JSON.stringify(input));
  if (!parsed || parsed.kind !== kind) throw Error('INVALID_PAYMENT_REQUEST');
  return parsed;
}
async function nativeContext(connection: string, network: WalletNetwork) {
  const current = scope;
  if (!current || current.connection !== connection || current.network !== network ||
      AppState.currentState !== 'active' || !chatOfferAvailable(network)) throw Error('WALLET_LOCKED');
  await current.ready;
  await assertWalletReadAccess();
  if (scope !== current || AppState.currentState !== 'active') throw Error('WALLET_LOCKED');
  return () => {
    if (scope !== current || AppState.currentState !== 'active') throw Error('WALLET_LOCKED');
  };
}
function nativeError(error: unknown): Error {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
  return Error(/^WALLET_[A-Z_]+$/.test(code) ? code : 'WALLET_REJECTED');
}
export async function authorizeChatOffer(connection: string, input: ChatPayment, pin: string, english: boolean) {
  const offer = payment(input, 'offer');
  if (Platform.OS === 'web') return browserWallet.authorizeOffer(connection, offer, pin);
  const current = await nativeContext(connection, offer.network);
  try {
    if (await native!.walletChatAuthorize!(JSON.stringify({ connection, payment: offer }), english) !== true) throw Error('WALLET_REJECTED');
    current();
  } catch (error) { throw nativeError(error); }
}
export function cancelChatOffer(connection: string, id: string) {
  if (Platform.OS === 'web') { browserWallet.cancelOffer(connection, id); return; }
  void native?.walletChatCancel?.(connection, id).catch(() => {});
}
function result(raw: string, p: ChatPayment, source: string): BrowserPaymentResult {
  if (typeof raw !== 'string' || raw.length > 2048) throw Error('WALLET_REJECTED');
  const value = JSON.parse(raw);
  if (!value || Object.keys(value).sort().join(',') !== 'hash,network,source,status' ||
      !['confirmed', 'pending', 'failed'].includes(value.status) || !/^[0-9a-f]{64}$/.test(value.hash) ||
      value.network !== p.network || value.source !== source) throw Error('WALLET_REJECTED');
  return { ...value, kind: 'payment', destination: p.destination, asset: p.asset, amount: p.amount, createdAt: Date.now() };
}
export async function acceptChatOffer(connection: string, input: ChatPayment, english: boolean): Promise<BrowserPaymentResult> {
  const p = payment(input, 'accept');
  if (Platform.OS === 'web') return browserWallet.acceptOffer(connection, p);
  const current = await nativeContext(connection, p.network);
  const owner = scope!;
  const runs = acceptanceRuns.get(owner) ?? new Map<string, Promise<BrowserPaymentResult>>();
  acceptanceRuns.set(owner, runs);
  const key = JSON.stringify([connection, p.id, p.network, p.source, p.destination, p.asset, p.amount, p.expiresAt]);
  if (!runs.has(key)) runs.set(key, (async () => {
    try {
      const raw = await native!.walletChatAccept!(JSON.stringify({ connection, payment: p }), english);
      current(); return result(raw, p, publicAccount(p.source!));
    } catch (error) { throw nativeError(error); }
  })());
  return runs.get(key)!;
}
export async function sendPaymentReceipt(connection: string, p: ChatPayment, paid: BrowserPaymentResult): Promise<void> {
  if (paid.status !== 'confirmed' || !/^[0-9a-f]{64}$/.test(paid.hash)) throw Error('INVALID_PAYMENT_REQUEST');
  const key = JSON.stringify([connection, p.id, p.network, paid.hash]);
  if (!receiptRuns.has(key)) {
    const send = (async () => {
      if (Platform.OS !== 'web') await nativeContext(connection, p.network);
      await sendChatPayment(connection, encodeChatPayment({ domain: p.domain, kind: 'receipt', id: p.id,
        network: p.network, destination: p.destination, asset: p.asset, amount: p.amount, hash: paid.hash }));
    })();
    receiptRuns.set(key, send);
    void send.catch(() => { if (receiptRuns.get(key) === send) receiptRuns.delete(key); });
    if (receiptRuns.size > 256) receiptRuns.delete(receiptRuns.keys().next().value!);
  }
  await receiptRuns.get(key);
}
/** Triggered by an authenticated native Read, not by opening a second modal.
 * The native core still requires its matching single-use preapproval and the
 * acceptance cached by that authenticated incoming Read. */
export async function processNativeChatAcceptance(connection: string, p: ChatPayment, english: boolean) {
  if (Platform.OS !== 'ios' || p.kind !== 'accept') return;
  const paid = await acceptChatOffer(connection, p, english);
  if (paid.status === 'confirmed') await sendPaymentReceipt(connection, p, paid);
}
export async function payNativeChatRequest(input: ChatPayment, english: boolean): Promise<BrowserPaymentResult> {
  const p = payment(input, 'request');
  const connection = scope?.connection ?? '';
  const current = await nativeContext(connection, p.network);
  const source = await openNativeWallet('address', p.network, english);
  current();
  try {
    const raw = await native!.walletChatPay!(JSON.stringify({ connection, payment: p }), english);
    current(); return result(raw, p, source);
  } catch (error) { throw nativeError(error); }
}

/** Independently check the transaction, not merely a matching claimed hash. */
export async function verifyChatReceipt(input: ChatPayment): Promise<boolean> {
  const p = payment(input, 'receipt');
  if (Platform.OS === 'web') return verifyChatPaymentReceipt(p);
  const current = await nativeContext(scope?.connection ?? '', p.network);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const root = await stellarJSON(p.network, fetch, '/', controller.signal) as Record<string, unknown>;
    current();
    if (root.network_passphrase !== NETWORKS[p.network].passphrase) throw Error('WRONG_NETWORK');
    const raw = await stellarJSON(p.network, fetch, `/transactions/${p.hash}`, controller.signal) as Record<string, unknown>;
    current();
    if (!raw || raw.hash !== p.hash || raw.successful !== true || typeof raw.envelope_xdr !== 'string') return false;
    const { TransactionBuilder } = await import('@stellar/stellar-sdk/base');
    current();
    const tx = TransactionBuilder.fromXDR(raw.envelope_xdr, NETWORKS[p.network].passphrase);
    if ('innerTransaction' in tx || Array.from(tx.hash(), x => x.toString(16).padStart(2, '0')).join('') !== p.hash ||
        tx.operations.length !== 1 || tx.memo.type !== 'text') return false;
    if (tx.memo.value === null) return false;
    const memo = typeof tx.memo.value === 'string' ? tx.memo.value : new TextDecoder().decode(tx.memo.value);
    if (memo !== paymentMemo(p.id)) return false;
    const op = tx.operations[0], asset = assetsFor(p.network).find(a => a.code === p.asset)!;
    if (op.type === 'createAccount') return p.asset === 'XLM' && op.destination === p.destination && stroops(op.startingBalance) === stroops(p.amount);
    return op.type === 'payment' && op.destination === p.destination && stroops(op.amount) === stroops(p.amount) &&
      (asset.issuer === null ? op.asset.isNative() : op.asset.getCode() === asset.code && op.asset.getIssuer() === asset.issuer);
  } finally { clearTimeout(timer); }
}
