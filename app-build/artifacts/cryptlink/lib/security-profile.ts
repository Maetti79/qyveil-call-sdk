import { useEffect, useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createSecurityProfilePolicy, PROFILE_RULES } from './security-profile-policy';

const KEY = 'qyveil.security-profile.v1';
export const securityProfiles = createSecurityProfilePolicy({
  load: () => AsyncStorage.getItem(KEY),
  save: value => AsyncStorage.setItem(KEY, value),
});
export function useSecurityProfile() {
  const state = useSyncExternalStore(securityProfiles.subscribe, securityProfiles.snapshot, securityProfiles.snapshot);
  useEffect(() => { void securityProfiles.load().catch(() => {}); }, []);
  // Derive from React's subscribed snapshot, not an untracked module-level read.
  return { ...state, rules: PROFILE_RULES[state.ready && !state.busy ? state.profile : 'paranoid'] };
}
