import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { acquireCaptureProtection } from '@/lib/capture-protection';

export type CaptureProtectionState = 'pending' | 'ready' | 'error';
export function useScreenCaptureProtection(): CaptureProtectionState {
  const [state, setState] = useState<CaptureProtectionState>(Platform.OS === 'ios' ? 'pending' : 'ready');
  useEffect(() => {
    // Browser is the developer peer, not the native iOS privacy boundary.
    if (Platform.OS !== 'ios') return;
    let live = true;
    setState('pending');
    const lease = acquireCaptureProtection();
    void lease.ready.then(() => { if (live) setState('ready'); })
      .catch(() => { if (live) setState('error'); });
    return () => {
      live = false;
      void lease.release().catch(() => {
        // A failed release leaves protection enabled; never reopen private UI.
      });
    };
  }, []);
  return state;
}
