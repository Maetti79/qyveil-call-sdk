import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { appPrivacy } from './app-privacy';
import { acquireCaptureProtection } from './capture-protection';
import { createCapturePolicy } from './capture-policy';
import { hideRead } from './reading';
import { securityProfiles } from './security-profile';

const browserKey = 'qyveil.browser.capture-protection-disabled.v1';
const nativeConfigurable = () => appPrivacy?.capturePreferenceVersion?.() === 1
  && typeof appPrivacy.getCaptureProtection === 'function'
  && typeof appPrivacy.setCaptureProtection === 'function';
export const capturePreferences = createCapturePolicy({
  async load() {
    await securityProfiles.load();
    if (Platform.OS === 'web') {
      const enabled = await AsyncStorage.getItem(browserKey) !== 'true' || !securityProfiles.rules().captureException;
      if (enabled) await AsyncStorage.setItem(browserKey, 'false');
      return { enabled, configurable: true };
    }
    if (Platform.OS !== 'ios' || !nativeConfigurable()) return { enabled: true, configurable: false };
    let enabled = await appPrivacy!.getCaptureProtection!();
    if (typeof enabled !== 'boolean') throw new Error('Invalid native capture preference');
    if (!enabled && !securityProfiles.rules().captureException) {
      enabled = await appPrivacy!.setCaptureProtection!(true);
      if (enabled !== true) throw new Error('Profile requires screen protection');
    }
    return { enabled, configurable: true };
  },
  async save(enabled) {
    if (!enabled && !securityProfiles.rules().captureException) throw new Error('Profile requires screen protection');
    if (Platform.OS === 'web') {
      await AsyncStorage.setItem(browserKey, enabled ? 'false' : 'true');
    } else {
      if (!nativeConfigurable() || await appPrivacy!.setCaptureProtection!(enabled) !== enabled) {
        throw new Error('Capture preference not confirmed');
      }
    }
  },
  acquire: () => Platform.OS === 'ios'
    ? acquireCaptureProtection()
    : { ready: Promise.resolve(), release: async () => {} },
  async conceal() {
    hideRead();
    if (Platform.OS === 'ios') {
      if (!appPrivacy?.hide) throw new Error('Native concealment unavailable');
      await appPrivacy.hide();
    }
  },
});
