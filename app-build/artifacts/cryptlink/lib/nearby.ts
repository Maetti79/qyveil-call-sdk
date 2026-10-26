import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

export type NearbyEvent = {
  kind: 'peers' | 'packet' | 'pairing' | 'error';
  peers?: { id: string; name: string }[];
  packet?: string;
};
interface NearbyModule {
  start(receiving: boolean): Promise<string>;
  startPairing?(receiving: boolean): Promise<string>;
  stop(): Promise<void>;
  send(peer: string, packet: string): Promise<void>;
  addListener(name: 'change', listener: (event: NearbyEvent) => void): { remove(): void };
}
export const nearby = Platform.OS === 'ios'
  ? requireOptionalNativeModule<NearbyModule>('QyveilNearby') : null;
export const nearbyPairingAvailable = !!nearby && typeof nearby.startPairing === 'function';
