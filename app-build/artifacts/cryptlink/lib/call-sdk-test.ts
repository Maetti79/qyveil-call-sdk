import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { gcm } from '@noble/ciphers/aes.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';

type CandidateModule = {
  status(): unknown;
  runQualification(): Promise<unknown>;
};

export type CallSDKTestState = 'available' | 'unsupported' | 'missing' | 'outdated' | 'excluded' | 'failed';
export type CallSDKTestResult = {
  passed: boolean;
  sdkIncluded: boolean;
  keyProvider: boolean;
  distinctClasses: boolean;
  requested256Bits: boolean;
  packetRoundTrip: boolean;
  packetTamper: boolean;
  packetWrongKeys: boolean;
  independentlyVerified256Bits: boolean;
};

// Read native evidence only; app configuration is not evidence of SDK inclusion.
function nativeModule(): CandidateModule | null {
  return Platform.OS === 'ios'
    ? requireOptionalNativeModule<CandidateModule>('QyveilCallCandidate') : null;
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

function fixtureHex(value: unknown, size: number): Uint8Array {
  if (typeof value !== 'string' || value.length !== size * 2 || !/^[0-9a-f]+$/.test(value)) {
    throw new Error('invalid-sdk-fixture');
  }
  return Uint8Array.from(value.match(/../g)!, byte => parseInt(byte, 16));
}

// Independent verification of PUBLIC test data. Never accepts application keys.
// The pinned SDK uses HKDF-SHA256 with 128 zero info bytes for frame/packet keys.
function verifyPublicPacketFixture(r: Record<string, unknown>): boolean {
  const plain = new TextEncoder().encode('Qyveil native AES-256 packet fixture');
  let key: Uint8Array | undefined;
  let decoded: Uint8Array | undefined;
  try {
    if (r.packetFixtureVersion !== 1) return false;
    const iv = fixtureHex(r.packetFixtureIV, 12);
    const ciphertext = fixtureHex(r.packetFixtureCiphertext, plain.length + 16);
    key = hkdf(sha256, new Uint8Array(32).fill(23),
      new TextEncoder().encode('qyveil-call-sdk-qualification'), new Uint8Array(128), 32);
    decoded = gcm(key, iv).decrypt(ciphertext);
    return decoded.length === plain.length && decoded.every((byte, i) => byte === plain[i]);
  } catch {
    return false;
  } finally {
    key?.fill(0); decoded?.fill(0);
  }
}

export function interpretCallSDKTest(value: unknown): CallSDKTestResult {
  const r = record(value);
  const sdkIncluded = r.sdkIncluded === true;
  const keyProvider = r.keyProviderFixturePassed === true;
  const distinctClasses = r.distinctSDKClasses === true;
  const requested256Bits = r.requestedKeyBits === 256;
  const packetRoundTrip = r.packetFixtureVersion === 1 && r.packetRoundTripPassed === true;
  const packetTamper = r.packetTamperRejected === true && r.packetIVRejected === true;
  const packetWrongKeys = r.packetKeyIndexRejected === true &&
    r.packetMissingKeyRejected === true && r.packetWrongKeyRejected === true;
  const independentlyVerified256Bits = verifyPublicPacketFixture(r);
  const scopeCorrect = r.qualificationVersion === 2 &&
    r.callsAvailable === false && r.releaseReady === false &&
    r.mediaFramesTested === false;
  return {
    passed: sdkIncluded && keyProvider && distinctClasses && requested256Bits && scopeCorrect &&
      packetRoundTrip && packetTamper && packetWrongKeys && independentlyVerified256Bits,
    sdkIncluded, keyProvider, distinctClasses, requested256Bits,
    packetRoundTrip, packetTamper, packetWrongKeys, independentlyVerified256Bits,
  };
}

export function callSDKTestAvailability(): CallSDKTestState {
  if (Platform.OS !== 'ios') return 'unsupported';
  try {
    const module = nativeModule();
    if (!module) return 'missing';
    const status = record(module.status());
    if (status.callsAvailable !== false || status.releaseReady !== false) return 'failed';
    if (status.sdkIncluded === true && status.qualificationVersion !== 2) return 'outdated';
    return status.sdkIncluded === true ? 'available'
      : status.sdkIncluded === false ? 'excluded' : 'failed';
  } catch {
    return 'failed';
  }
}

export async function runCallSDKTest(): Promise<CallSDKTestResult> {
  if (callSDKTestAvailability() !== 'available') throw new Error('call-sdk-unavailable');
  const module = nativeModule();
  if (!module) throw new Error('call-sdk-unavailable');
  // No keys, contacts, messages, permissions or network parameters cross this boundary.
  return interpretCallSDKTest(await module.runQualification());
}
