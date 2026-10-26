import AsyncStorage from '@react-native-async-storage/async-storage';
import type { CallPreferences } from './state';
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
  current: () => ({ ...preferences }),
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  async load() {
    const started = revision;
    try {
      const raw = await AsyncStorage.getItem(KEY);
      if (started !== revision) return { ...preferences };
      const value = raw ? JSON.parse(raw) : { audio: false, video: false };
      if (!value || typeof value.audio !== 'boolean' || typeof value.video !== 'boolean') throw Error('Invalid call preferences');
      publish({ audio: value.audio, video: value.video });
    } catch (error) {
      if (started === revision) publish({ audio: false, video: false });
      throw error;
    }
    return { ...preferences };
  },
  async save(value: CallPreferences) {
    if (typeof value.audio !== 'boolean' || typeof value.video !== 'boolean') throw Error('Invalid call preferences');
    await AsyncStorage.setItem(KEY, JSON.stringify(value));
    publish(value);
  },
};
