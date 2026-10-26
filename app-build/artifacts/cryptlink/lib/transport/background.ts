import { requireOptionalNativeModule } from 'expo';

export type NotificationPermission = 'notDetermined' | 'denied' | 'authorized' | 'provisional' | 'ephemeral' | 'unknown';
export type BackgroundStatus = {
  available: boolean; enabled: boolean; registered: boolean;
  revocationPending: boolean; state: string;
  notificationPermission?: NotificationPermission; notificationFeatures?: boolean;
  apnsRegistered?: boolean; serverRegistered?: boolean; canRegister?: boolean;
  automaticSetup?: boolean;
};
interface BackgroundModule {
  backgroundTransportVersion(): number;
  backgroundStatus(): Promise<BackgroundStatus>;
  backgroundSetEnabled(enabled: boolean): Promise<void>;
  backgroundOpenSettings(): Promise<void>;
  backgroundRequestNotificationPermission?(): Promise<NotificationPermission>;
  backgroundTestNotification?(): Promise<void>;
  backgroundRetryRegistration?(): Promise<void>;
  backgroundTestRemoteNotification?(): Promise<{providerAccepted:boolean;deliveryConfirmed:false}>;
}
function module(): BackgroundModule | null {
  const native = requireOptionalNativeModule<BackgroundModule>('QyveilBackgroundTransport');
  return [1, 2].includes(native?.backgroundTransportVersion?.() ?? 0) ? native : null;
}
export async function backgroundStatus(): Promise<BackgroundStatus | null> {
  return module()?.backgroundStatus() ?? null;
}
export async function setBackgroundEnabled(enabled: boolean): Promise<void> {
  const native = module();
  if (!native) throw new Error('Background transport unavailable; new iPhone build required');
  await native.backgroundSetEnabled(enabled);
}
export async function openBackgroundSettings(): Promise<void> {
  const native = module();
  if (!native) throw new Error('Background transport unavailable');
  await native.backgroundOpenSettings();
}
export async function requestPushPermission(): Promise<NotificationPermission> {
  const native = module();
  if (!native?.backgroundRequestNotificationPermission) throw new Error('New iPhone build required for notification permissions');
  return native.backgroundRequestNotificationPermission();
}
export async function testPushNotification(): Promise<void> {
  const native = module();
  if (!native?.backgroundTestNotification) throw new Error('New iPhone build required for notification test');
  await native.backgroundTestNotification();
}
export async function retryBackgroundRegistration(): Promise<void> {
  const native = module();
  if (!native?.backgroundRetryRegistration) throw new Error('New iPhone build required for registration checks');
  await native.backgroundRetryRegistration();
}
export async function testRemotePushNotification(): Promise<{providerAccepted:boolean;deliveryConfirmed:false}> {
  const native = module();
  if (!native?.backgroundTestRemoteNotification) throw new Error('New iPhone build required for remote notification test');
  return native.backgroundTestRemoteNotification();
}
