import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

// Browser testing only: unlike SecureStore, these values are accessible to scripts.
// Keep the namespace separate and never use this adapter as a native fallback.
const browserKey = (key: string) => `cryptlink.web-test.keys.${key}`;
async function requireNativeStorage() {
  if (!['ios', 'android'].includes(Platform.OS) || !await SecureStore.isAvailableAsync()) {
    throw new Error('Geschützter Gerätespeicher ist nicht verfügbar. Zugriff gesperrt.');
  }
}
export async function getItemAsync(key: string) {
  if (Platform.OS === 'web') return AsyncStorage.getItem(browserKey(key));
  await requireNativeStorage();
  return SecureStore.getItemAsync(key);
}
export async function setItemAsync(key: string, value: string, options?: SecureStore.SecureStoreOptions) {
  if (Platform.OS === 'web') return AsyncStorage.setItem(browserKey(key), value);
  await requireNativeStorage();
  return SecureStore.setItemAsync(key, value, options);
}
export async function deleteItemAsync(key: string) {
  if (Platform.OS === 'web') return AsyncStorage.removeItem(browserKey(key));
  await requireNativeStorage();
  return SecureStore.deleteItemAsync(key);
}