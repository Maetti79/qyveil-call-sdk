import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import * as KeyStorage from './key-storage';
import { nativeGuard } from './guard';
import { eraseRatchetLab } from './ratchet-lab';
import { eraseLegacyKeysConfirmed } from './pin-storage';

export const STORE = Platform.OS === 'web' ? 'cryptlink.web-test.vault.v3' : 'cryptlink.encrypted-vault.v3';
export const KEY = 'cryptlink.vault-key.v3';
export const LOCK = 'cryptlink.app-lock.v1';
export const PEPPER = 'cryptlink.pin-secret.v1';
export const legacyStores = Platform.OS === 'web' ? [] : ['cryptlink.encrypted-vault.v1', 'cryptlink.encrypted-vault.v2'];
export const secureOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
export async function eraseDeviceData() {
  // Only called following an explicit data-loss confirmation.
  await eraseLegacyKeysConfirmed();
  await eraseRatchetLab();
  await eraseRatchetLab(true);
  if (nativeGuard) await nativeGuard.clearKeys();
  if (Platform.OS === 'web') await KeyStorage.deleteItemAsync(KEY);
  await AsyncStorage.multiRemove([STORE, ...legacyStores, 'qyveil.display-preferences.v1']);
  await KeyStorage.deleteItemAsync('qyveil.panic-pin.v1');
  await KeyStorage.deleteItemAsync('qyveil.panic-pending.v1');
  // Delete the lock last so interrupted deletion cannot silently bypass an existing PIN.
  await KeyStorage.deleteItemAsync(LOCK);
  await KeyStorage.deleteItemAsync(PEPPER);
}