import { useEffect, useSyncExternalStore } from 'react';
import { capturePreferences } from '@/lib/capture-preferences';

export type CaptureProtectionState = 'pending' | 'ready' | 'error';
export function useScreenCaptureProtection(): CaptureProtectionState {
  const pref = useCapturePreference();
  // App-lifetime ownership: navigation and Strict Mode remounts never release protection.
  useEffect(() => { void capturePreferences.initialize(); }, []);
  return pref.state;
}
export function useCapturePreference() {
  return useSyncExternalStore(capturePreferences.subscribe, capturePreferences.snapshot, capturePreferences.snapshot);
}
