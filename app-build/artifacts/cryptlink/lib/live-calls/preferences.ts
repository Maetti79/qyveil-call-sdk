import AsyncStorage from '@react-native-async-storage/async-storage';
import type { CallPreferences } from './state';
import { securityProfiles } from '../security-profile';
const KEY = 'qyveil-live-call-preferences-v1';
let preferences: CallPreferences = { audio: false, video: false };
let revision = 0;
const listeners = new Set<() => void>();
function publish(value: CallPreferences) {
  revision++;
  preferences = { ...value };
  for (const listener of listeners) listener();
}
export const callPreferences = {
  current: () => securityProfiles.rules().calls ? { ...preferences } : { audio: false, video: false },
  subscribe(listener: () => void) {
    listeners.add(listener);
    const unsubscribe = securityProfiles.subscribe(listener);
    return () => { listeners.delete(listener); unsubscribe(); };
  },
  async load() {
    await securityProfiles.load();
    const started = revision;
    try {
      const raw = await AsyncStorage.getItem(KEY);
      if (started !== revision) return callPreferences.current();
      const value = raw ? JSON.parse(raw) : { audio: false, video: false };
      if (!value || typeof value.audio !== 'boolean' || typeof value.video !== 'boolean') throw Error('Invalid call preferences');
      publish({ audio: value.audio, video: value.video });
    } catch (error) {
      if (started === revision) publish({ audio: false, video: false });
      throw error;
    }
    return callPreferences.current();
  },
  async save(value: CallPreferences) {
    if (typeof value.audio !== 'boolean' || typeof value.video !== 'boolean') throw Error('Invalid call preferences');
    await securityProfiles.load();
    if ((value.audio || value.video) && !securityProfiles.configurationRules().calls) throw Error('Profile disallows calls');
    await AsyncStorage.setItem(KEY, JSON.stringify(value));
    if ((value.audio || value.video) && !securityProfiles.configurationRules().calls) {
      const disabled = { audio: false, video: false };
      await AsyncStorage.setItem(KEY, JSON.stringify(disabled)); publish(disabled);
      throw Error('Profile changed while saving call preferences');
    }
    publish(value);
  },
};
