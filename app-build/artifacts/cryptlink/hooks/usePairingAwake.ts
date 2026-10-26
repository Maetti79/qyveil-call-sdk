import { useCallback, useId, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { activateKeepAwakeAsync, deactivateKeepAwake, isAvailableAsync } from 'expo-keep-awake';

/** Prevent screen sleep during visible pairing, never bypass the app/PIN lock. */
export function usePairingAwake(enabled: boolean) {
  const id = useId();
  const sequence = useRef(0);
  const [unavailable, setUnavailable] = useState(false);
  useFocusEffect(useCallback(() => {
    if (!enabled) return;
    let focused = true;
    let stop: (() => void) | undefined;
    setUnavailable(false);
    const start = () => {
      stop?.();
      let cancelled = false;
      let acquired = false;
      // Unique per acquisition: late completion must not release a newer lease.
      const tag = `qyveil-pairing-${id}-${++sequence.current}`;
      const release = () => deactivateKeepAwake(tag).catch(() => {
        if (focused) setUnavailable(true);
        console.warn('Pairing screen wake lock could not be released.');
      });
      stop = () => {
        cancelled = true;
        if (acquired) { acquired = false; void release(); }
      };
      void (async () => {
        try {
          if (!await isAvailableAsync()) throw new Error('Screen wake lock unavailable');
          if (cancelled) return;
          await activateKeepAwakeAsync(tag);
          acquired = true;
          if (cancelled) { acquired = false; await release(); }
          else if (focused) setUnavailable(false);
        } catch {
          if (!cancelled && focused) setUnavailable(true);
        }
      })();
    };
    if (AppState.currentState === 'active') start();
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') start();
      else { stop?.(); stop = undefined; }
    });
    return () => { focused = false; listener.remove(); stop?.(); };
  }, [enabled, id]));
  return enabled && unavailable;
}
