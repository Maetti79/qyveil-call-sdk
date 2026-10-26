import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { useAppLock } from '@/providers/AppLockProvider';
import { useVault } from '@/providers/VaultProvider';
import { transferPreferences } from '@/lib/transfer-preferences';
import { transportService } from '@/lib/transport/service';
import { backgroundStatus, setBackgroundEnabled } from '@/lib/transport/background';
import { defaultTransportOrigin } from '@/lib/transport/default-origin';

/** Foreground/PIN-unlocked setup only; native transport still queues ciphertext. */
export function AutomaticPushSetup() {
  const { unlocked } = useAppLock();
  const vault = useVault();
  const enabled = transferPreferences(vault.settings.transfers).push;
  useEffect(() => {
    if (!unlocked || !enabled || Platform.OS !== 'ios') return;
    let disposed = false, working = false;
    let release: (() => void) | undefined;
    const live = () => !disposed && AppState.currentState === 'active';
    async function resume() {
      if (!live() || working) return;
      working = true;
      try {
        const status = await backgroundStatus();
        if (!live() || !status || status.automaticSetup !== true) return;
        const permitted = ['authorized', 'provisional', 'ephemeral'].includes(status.notificationPermission ?? '');
        transportService.noteRegistration(permitted && status.registered);
        if (!permitted) {
          if (status.enabled) await setBackgroundEnabled(false);
          return; // Never prompt for OS consent from an automatic lifecycle hook.
        }
        await transportService.prepareAutomatic(defaultTransportOrigin(), live);
        if (!live()) return;
        const prepared = await backgroundStatus();
        if (!live()) return;
        if (prepared && !prepared.enabled && prepared.canRegister) await setBackgroundEnabled(true);
        if (!live()) return;
        release ??= transportService.start();
        await transportService.synchronizeAutomatic(live);
      } catch { /* Existing registration/contact status shows failure; never claim ready. */ }
      finally { working = false; }
    }
    void resume();
    const timer = setInterval(() => void resume(), 8000);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void resume();
      else { release?.(); release = undefined; }
    });
    return () => { disposed = true; transportService.noteRegistration(false); clearInterval(timer); subscription.remove(); release?.(); };
  }, [enabled, unlocked]);
  return null;
}
