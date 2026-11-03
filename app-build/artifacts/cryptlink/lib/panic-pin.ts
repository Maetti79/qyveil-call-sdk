import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { getRandomBytesAsync } from 'expo-crypto';
import { bytesToHex } from '@noble/hashes/utils.js';
import * as storage from './key-storage';
import { equalVerifier, pinVerifier, validAppPin } from './app-lock';

export const PANIC_CONFIG='qyveil.panic-pin.v1';
export const PANIC_PENDING='qyveil.panic-pending.v1';
const PEPPER='cryptlink.pin-secret.v1';
interface NativePanic {
  panicPinVersion(): number;
  panicPinEnabled(): Promise<boolean>;
  panicPinConfigure(normal: string,next: string|null): Promise<void>;
  panicLogin(pin: string,english: boolean): Promise<boolean>;
  panicFinish(): Promise<void>;
}
const native=Platform.OS==='ios'?requireOptionalNativeModule<NativePanic>('QyveilRatchetProbe'):null;
export const panicSupported=Platform.OS==='web'||native?.panicPinVersion?.()===1;
async function config() {
  const raw=await storage.getItemAsync(PANIC_CONFIG);
  if(!raw)return null;
  const c=JSON.parse(raw);
  if(c.v!==1||!/^[a-f0-9]{32}$/.test(c.salt)||!/^[a-f0-9]{64}$/.test(c.verifier))throw Error('Invalid Panic PIN configuration');
  return c as {v:1;salt:string;verifier:string};
}
export async function panicEnabled() {
  if(!panicSupported)return false;
  return Platform.OS==='web'?!!await config():native!.panicPinEnabled();
}
async function matchesWeb(pin:string) {
  const c=await config();if(!c)return false;
  const pepper=await storage.getItemAsync(PEPPER);if(!pepper)throw Error('PIN secret unavailable');
  return equalVerifier(await pinVerifier(pin,pepper,c.salt),c.verifier);
}
export async function assertDifferentPanicPin(pin:string) {
  if(Platform.OS==='web'&&await matchesWeb(pin))throw Error('Normal PIN and Panic PIN must be different');
}
export async function configurePanicPin(normal:string,next:string|null,assertActive:()=>void) {
  if(!panicSupported||!validAppPin(normal)||(next!==null&&(!validAppPin(next)||next===normal)))throw Error('Invalid Panic PIN');
  if(Platform.OS!=='web'){assertActive();await native!.panicPinConfigure(normal,next);return;}
  if(next===null){assertActive();await storage.deleteItemAsync(PANIC_CONFIG);return;}
  const pepper=await storage.getItemAsync(PEPPER);if(!pepper)throw Error('PIN secret unavailable');
  const salt=bytesToHex(await getRandomBytesAsync(16));
  const verifier=await pinVerifier(next,pepper,salt);
  assertActive();
  await storage.setItemAsync(PANIC_CONFIG,JSON.stringify({v:1,salt,verifier}));
}
export async function nativePanicLogin(pin:string,english:boolean) {
  if(!native||!panicSupported)throw Error('Native Panic PIN build required');
  return native.panicLogin(pin,english);
}
export async function webPanicLogin(pin:string) {
  if(Platform.OS!=='web')throw Error('Browser-only PIN check');
  if(!await matchesWeb(pin))return false;
  // Write intent before any deletion. A normal login also resumes this intent.
  await storage.setItemAsync(PANIC_PENDING,'1');
  return true;
}
export async function webPanicPending() {
  const pending=await storage.getItemAsync(PANIC_PENDING);
  if(pending!==null&&pending!=='1')throw Error('Invalid cleanup state');
  return pending==='1';
}
export async function finishPanicCleanup(english:boolean,assertActive:()=>void) {
  // Preserve routing identities/revisions as well as MLS pairings. Deleting
  // these would make re-enabling Push appear to replay an older registration.
  if(Platform.OS!=='web'){
    const {setBackgroundEnabled}=await import('./transport/background');
    await setBackgroundEnabled(false);
  }
  const {pauseTransportForPanic}=await import('./transport/service');
  await pauseTransportForPanic();
  assertActive();
  // Remove local avatars before clearing the protected messages. If cleanup
  // fails, the pending Panic action remains retryable; no silent remnants.
  const {clearContactAvatars}=await import('./contact-avatars');
  await clearContactAvatars();
  assertActive();
  if(Platform.OS==='web'){
    const {labRequest}=await import('./ratchet-lab');
    await labRequest({operation:'PanicClear',name_prefix:english?'Contact':'Kontakt'},true);
  }
  assertActive();
  if(Platform.OS==='web')await storage.deleteItemAsync(PANIC_PENDING);
  else await native!.panicFinish();
}
