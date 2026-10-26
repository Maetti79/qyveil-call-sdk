import { pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';

export interface LockConfig {
  v: 1; salt: string; verifier: string; failures: number; blockedUntil: number; biometric: boolean;
}
export function validPin(pin: string) { return /^\d{6}$/.test(pin); }
export function validAppPin(pin: string) { return /^\d{8}$/.test(pin); }
export function validUnlockPin(pin: string) { return validAppPin(pin); }
export async function pinVerifier(pin: string, pepper: string, salt: string) {
  if (!validAppPin(pin)) throw new Error('Ungültige PIN-Daten.');
  return deriveVerifier(pin, pepper, salt);
}
// Optional connection locks are separate from the eight-digit app PIN.
export async function connectionPinVerifier(pin: string, pepper: string, salt: string) {
  if (!validPin(pin)) throw new Error('Ungültige PIN-Daten.');
  return deriveVerifier(pin, pepper, salt);
}
async function deriveVerifier(pin: string, pepper: string, salt: string) {
  if (!/^[a-f0-9]{64}$/.test(pepper) || !/^[a-f0-9]{32}$/.test(salt)) throw new Error('Ungültige PIN-Daten.');
  const input = new TextEncoder().encode(`${pin}:${pepper}`);
  try {
    const derived = await pbkdf2Async(sha256, input, hexToBytes(salt), { c: 210000, dkLen: 32, asyncTick: 10 });
    try { return bytesToHex(derived); } finally { derived.fill(0); }
  } finally { input.fill(0); }
}
export function equalVerifier(a: string, b: string) {
  if (a.length !== 64 || b.length !== 64) return false;
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
export function nextFailure(config: LockConfig, now: number): LockConfig {
  const failures = Math.min(config.failures + 1, 100);
  const cooldownSeconds = [0, 0, 5, 60, 30 * 60, 2 * 60 * 60, 12 * 60 * 60];
  const seconds = cooldownSeconds[Math.min(failures - 1, cooldownSeconds.length - 1)];
  return { ...config, failures, blockedUntil: now + seconds * 1000 };
}
export function parseLockConfig(raw: string): LockConfig {
  const c = JSON.parse(raw);
  if (c?.v !== 1 || !/^[a-f0-9]{32}$/.test(c.salt) || !/^[a-f0-9]{64}$/.test(c.verifier) ||
    !Number.isInteger(c.failures) || c.failures < 0 || c.failures > 100 ||
    !Number.isSafeInteger(c.blockedUntil) || c.blockedUntil < 0 || typeof c.biometric !== 'boolean') {
    throw new Error('Die PIN-Konfiguration ist beschädigt. Sie wird nicht überschrieben.');
  }
  return c;
}