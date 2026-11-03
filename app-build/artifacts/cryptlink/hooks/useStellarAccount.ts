import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from 'expo-router';
import { useVault } from '@/providers/VaultProvider';
import { useWalletAvailability } from './useWalletAvailability';
import { createAccountSession } from '@/lib/wallet/account-session';
import { walletNetwork } from '@/lib/wallet/stellar';
import { assertWalletReadAccess, revokeNativeWalletAuthorization } from '@/lib/wallet/native-security';
import type { WalletError } from '@/lib/wallet/horizon';

/** Intentionally memory-only: no address book, disk cache or secret handling.
 * Clear on blur, lock/background, profile/toggle changes and network changes. */
export function useStellarAccount() {
  const { settings } = useVault();
  const eligible = useWalletAvailability();
  const focused = useIsFocused();
  const network = walletNetwork(settings.walletNetwork);
  const session = useRef<ReturnType<typeof createAccountSession> | null>(null);
  if (!session.current) session.current = createAccountSession();
  const store = session.current;
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const [draft, setDraft] = useState('');
  const [consent, setConsentValue] = useState(false);
  const [securityError, setSecurityError] = useState<WalletError | null>(null);
  const lifecycle = useRef(0);
  const scope = useRef({ network, eligible, focused });
  scope.current = { network, eligible, focused };
  const revoke = (generation: number) => {
    void revokeNativeWalletAuthorization().catch(() => {
      if (generation !== lifecycle.current) return;
      store.clear(); setSecurityError('WALLET_LOCKED');
    });
  };
  const clear = () => {
    lifecycle.current++; store.clear(); setDraft(''); setConsentValue(false); setSecurityError(null);
    revoke(lifecycle.current);
  };
  const setConsent = (value: boolean) => {
    if (!value) { lifecycle.current++; store.clear(); revoke(lifecycle.current); }
    setConsentValue(value);
  };
  useEffect(() => {
    clear();
    const listener = AppState.addEventListener('change', status => { if (status !== 'active') clear(); });
    return () => {
      lifecycle.current++; listener.remove(); store.clear();
      // Revoke after unmount too; a failure must not publish component state.
      revoke(lifecycle.current - 1);
    };
  }, [store, network, eligible, focused]);
  const inspect = async (address: string) => {
    if (!scope.current.eligible || !scope.current.focused || AppState.currentState !== 'active' || !consent) return;
    const generation = lifecycle.current;
    const selectedNetwork = scope.current.network;
    setSecurityError(null);
    try {
      await revokeNativeWalletAuthorization();
      await assertWalletReadAccess();
      if (generation !== lifecycle.current || !scope.current.eligible || !scope.current.focused ||
          scope.current.network !== selectedNetwork || AppState.currentState !== 'active') return;
      await store.inspect(selectedNetwork, address);
    } catch (error) {
      if (generation !== lifecycle.current) return;
      store.clear();
      setSecurityError(error instanceof Error && error.message === 'NATIVE_REQUIRED' ? 'NATIVE_REQUIRED' : 'WALLET_LOCKED');
    }
  };
  // Scope is also checked during render, before effects can clear stale data.
  const account = eligible && focused && state.account?.network === network ? state.account : null;
  return {
    ...state, error: securityError ?? state.error, account, network, draft, setDraft, consent, setConsent,
    connect: () => inspect(draft),
    refresh: () => inspect(account?.address ?? draft),
    disconnect: clear,
  };
}
