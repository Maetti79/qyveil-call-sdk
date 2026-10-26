import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

interface AppPrivacyModule {
  appProtectionState?(): Promise<boolean>;
  addListener(name: 'appProtection', listener: (event: { reason: 'capture' | 'screenshot' }) => void): { remove(): void };
}
/** Display protection only; never invokes the legacy biometric/key-policy module. */
const nativePrivacyModule = Platform.OS === 'ios' ? requireOptionalNativeModule<AppPrivacyModule>('CryptLinkPrivacy') : null;
export const appPrivacy = nativePrivacyModule && typeof nativePrivacyModule.appProtectionState === 'function' ? nativePrivacyModule : null;
