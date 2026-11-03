import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useAppLock } from '@/providers/AppLockProvider';
import { useVault } from '@/providers/VaultProvider';
import { transferPreferences } from '@/lib/transfer-preferences';
import { transportService } from '@/lib/transport/service';
import { defaultTransportOrigin } from '@/lib/transport/default-origin';
import { transportAvailable } from '@/lib/transport/credentials';

/** Shared browser/iPhone foreground setup. Pull never requires APNs consent. */
export function AutomaticPullSetup() {
  const { unlocked } = useAppLock();
  const vault = useVault();
  const enabled = transferPreferences(vault.settings.transfers).pull;
  useEffect(() => {
    transportService.notePull(enabled && unlocked);
    if (!enabled || !unlocked || !transportAvailable) return;
    let disposed = false, working = false;
    let release: (() => void) | undefined;
    const live = () => !disposed && AppState.currentState === 'active';
    async function resume() {
      if (!live() || working) return;
      working = true;
      try {
        await transportService.prepareAutomatic(defaultTransportOrigin(), live);
        if (!live()) return;
        release ??= transportService.start(true);
        await transportService.synchronizeAutomatic(live);
      } catch { /* Existing contact transport status reports readiness; never claim delivery. */ }
      finally { working = false; }
    }
    void resume();
    // Setup checks do not poll pending transfers. The shared service enforces
    // the five-minute Pull cadence and owns session deduplication.
    const timer = setInterval(() => void resume(), 8000);
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') void resume();
      else { release?.(); release = undefined; }
    });
    return () => {
      disposed = true; clearInterval(timer); sub.remove(); release?.();
      transportService.notePull(false);
    };
  }, [enabled, unlocked]);
  return null;
}
