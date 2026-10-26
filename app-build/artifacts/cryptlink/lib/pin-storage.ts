import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
interface PinStore {
  pinStorageVersion?: () => number;
  ratchetPinProtected: () => Promise<boolean>;
  ratchetUnlock: (pin: string) => Promise<void>;
  ratchetUnlockExisting: (pin: string) => Promise<void>;
  ratchetChangePin: (pin: string, next: string) => Promise<void>;
  ratchetLock: () => Promise<void>;
  eraseLegacyKeysConfirmed: () => Promise<void>;
}
const store = Platform.OS === 'ios' ? requireOptionalNativeModule<PinStore>('QyveilRatchetProbe') : null;
function requireStore() {
    if (!store || store.pinStorageVersion?.() !== 4) throw new Error('Bitte die neue iPhone-Version installieren. Nativer PIN-Schutz ist nicht verfügbar.');
  return store;
}
export async function pinStorageProtected() {
  return Platform.OS === 'web' ? false : requireStore().ratchetPinProtected();
}
export async function unlockPinStorage(pin: string) {
  if (Platform.OS !== 'web') await requireStore().ratchetUnlock(pin);
}
export async function unlockExistingPinStorage(pin: string) {
  if (Platform.OS !== 'web') await requireStore().ratchetUnlockExisting(pin);
}
export async function changePinStorage(pin: string, next: string) {
  if (Platform.OS !== 'web') await requireStore().ratchetChangePin(pin, next);
}
export async function lockPinStorage() {
  if (Platform.OS !== 'web' && [1, 2, 3, 4].includes(store?.pinStorageVersion?.() ?? 0)) await store!.ratchetLock();
}
export async function eraseLegacyKeysConfirmed() {
  if (Platform.OS !== 'web') await requireStore().eraseLegacyKeysConfirmed();
}