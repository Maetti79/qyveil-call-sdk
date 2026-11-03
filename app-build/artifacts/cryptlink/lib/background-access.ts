import { useEffect, useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { securityProfiles } from './security-profile';
import { createBackgroundAccessPolicy } from './background-access-policy';

const KEY = 'qyveil.background-access.v1';
export const backgroundAccess = createBackgroundAccessPolicy({
  load: () => AsyncStorage.getItem(KEY),
  save: value => AsyncStorage.setItem(KEY, value),
  profile: securityProfiles.snapshot,
  subscribeProfile: securityProfiles.subscribe,
});
export function useBackgroundAccess() {
  const state = useSyncExternalStore(backgroundAccess.subscribe, backgroundAccess.snapshot, backgroundAccess.snapshot);
  useEffect(() => {
    void Promise.all([securityProfiles.load(), backgroundAccess.load()]).catch(() => {});
  }, []);
  return state;
}
