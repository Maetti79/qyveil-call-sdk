import type { SecurityProfile } from './security-profile-policy';

type ProfileState = { profile: SecurityProfile; ready: boolean; busy: boolean };
/** Preference only: never a PIN, vault unlock, or background execution grant. */
export function createBackgroundAccessPolicy(options: {
  load(): Promise<string | null>;
  save(value: string): Promise<void>;
  profile(): ProfileState;
  subscribeProfile(listener: () => void): () => void;
}) {
  let configured = true, ready = false, busy = false, error = false;
  let loading: Promise<void> | null = null;
  const listeners = new Set<() => void>();
  function state() {
    const p = options.profile();
    const allowed = p.ready && !p.busy && p.profile !== 'paranoid';
    return { enabled: ready && !busy && !error && allowed && configured,
      configured, ready, busy, error, allowed };
  }
  let snapshot = state();
  function publish() {
    snapshot = state();
    listeners.forEach(fn => fn());
  }
  options.subscribeProfile(publish);
  const policy = {
    snapshot: () => snapshot,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    load(): Promise<void> {
      if (ready && !error) return Promise.resolve();
      if (loading) return loading;
      loading = options.load().then(raw => {
        if (raw !== null && raw !== 'true' && raw !== 'false') throw Error('Invalid background preference');
        configured = raw !== 'false'; ready = true; error = false; publish();
      }).catch(e => { error = true; publish(); throw e; }).finally(() => { loading = null; });
      return loading;
    },
    async setEnabled(enabled: boolean) {
      if (typeof enabled !== 'boolean') throw Error('Invalid background preference');
      await policy.load();
      if (busy) throw Error('Background preference change in progress');
      if (enabled && !state().allowed) throw Error('Profile prohibits background access');
      busy = true; error = false; publish();
      try {
        await options.save(String(enabled));
        configured = enabled;
      } catch (e) {
        error = true;
        throw e;
      } finally { busy = false; publish(); }
    },
  };
  return policy;
}
