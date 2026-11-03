import { fetchStellarAccount, type AccountSnapshot, type WalletError } from './horizon';
import { publicAccount, type WalletNetwork } from './stellar';

type State = {
  account: AccountSnapshot | null; loading: boolean; error: WalletError | null; updatedAt: number | null;
};
type Loader = typeof fetchStellarAccount;
export function createAccountSession(load: Loader = fetchStellarAccount) {
  let state: State = { account: null, loading: false, error: null, updatedAt: null };
  let generation = 0;
  let pending: AbortController | null = null;
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<State>) => { state = { ...state, ...patch }; listeners.forEach(fn => fn()); };
  const clear = () => {
    generation++; pending?.abort(); pending = null;
    publish({ account: null, loading: false, error: null, updatedAt: null });
  };
  return {
    snapshot: () => state,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    clear,
    async inspect(network: WalletNetwork, input: string) {
      const current = ++generation;
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      // An attempt at another account/network must never retain the previous result.
      const same = state.account?.network === network && state.account.address === input.trim();
      publish({ loading: true, error: null, ...(!same ? { account: null, updatedAt: null } : {}) });
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        const address = publicAccount(input);
        const result = await load(network, address, controller.signal);
        if (current !== generation) return;
        if (controller.signal.aborted) throw Error('NETWORK');
        publish({ account: result, updatedAt: Date.now(), error: null });
      } catch (error) {
        if (current !== generation) return;
        const reason = error instanceof Error ? error.message : '';
        publish({ error: ['INVALID_ADDRESS', 'WRONG_NETWORK', 'INVALID_RESPONSE'].includes(reason)
          ? reason as WalletError : 'NETWORK' });
      } finally {
        clearTimeout(timer);
        if (current === generation) { pending = null; publish({ loading: false }); }
      }
    },
  };
}
