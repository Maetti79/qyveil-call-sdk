import type { BackgroundStatus, NotificationPermission } from './background';

// Browser remains a foreground development peer, not a background WebRTC claim.
export async function backgroundStatus(): Promise<BackgroundStatus | null> { return null; }
export async function setBackgroundEnabled(_enabled: boolean): Promise<void> {
  throw new Error('Native iPhone background transport required');
}
export async function openBackgroundSettings(): Promise<void> {
  throw new Error('Native iPhone settings required');
}
export async function requestPushPermission(): Promise<NotificationPermission> {
  throw new Error('Native iPhone notification permissions required');
}
export async function testPushNotification(): Promise<void> {
  throw new Error('Native iPhone notification test required');
}
export async function retryBackgroundRegistration(): Promise<void> {
  throw new Error('Native iPhone registration required');
}
export async function testRemotePushNotification(): Promise<{providerAccepted:boolean;deliveryConfirmed:false}> {
  throw new Error('Native iPhone remote notification test required');
}
