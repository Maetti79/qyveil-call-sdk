import { useEffect, useRef } from 'react';
import { useBackgroundAccess } from '@/lib/background-access';
import { authorizeBackgroundScheduled } from '@/lib/transport/background-scheduled';

/** Only a successful app unlock may grant the native six-hour lease.
 * Background-induced UI locking does not revoke this narrowly scoped lease.
 * Settings/profile changes do revoke it, without ever retaining the PIN. */
export function BackgroundAccessLifecycle({ unlocked }: { unlocked: boolean }) {
  const access = useBackgroundAccess();
  const granted = useRef(false);
  const wasUnlocked = useRef(false);
  useEffect(() => {
    if (!access.enabled) {
      granted.current = false;
      void authorizeBackgroundScheduled(false).catch(() => {});
    } else if (unlocked && (!granted.current || !wasUnlocked.current)) {
      granted.current = true;
      void authorizeBackgroundScheduled(true).catch(() => { granted.current = false; });
    }
    wasUnlocked.current = unlocked;
  }, [access.enabled, unlocked]);
  useEffect(() => () => { void authorizeBackgroundScheduled(false).catch(() => {}); }, []);
  return null;
}
