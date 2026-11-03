// Runtime-only, non-extractable PBKDF2 key. No PIN, seed or wallet root is retained here.
type Session = { owner: string; verify: (pin: string) => Promise<void>; material: CryptoKey; stamp: string };
const STAMP_KEY = 'qyveil-browser-wallet-credential-v1';
export const browserWalletCredentialStamp = () => localStorage.getItem(STAMP_KEY) ?? '';
let session: Session | null = null;
let version = 0;
let enabled = false;
const listeners = new Set<() => void>();
const changed = () => { version++; for (const listener of listeners) listener(); };
export const subscribeBrowserSession = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const browserSessionRevision = () => version;
export function setBrowserWalletPolicy(value: boolean) { if (enabled !== value) { enabled = value; changed(); } }
async function importPINMaterial(pin: string): Promise<CryptoKey> {
  if (!/^\d{8}$/.test(pin) || !globalThis.crypto?.subtle) throw Error('WALLET_LOCKED');
  const bytes = new TextEncoder().encode(pin);
  try { return await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveKey']); }
  finally { bytes.fill(0); }
}
export async function startBrowserWalletSession(owner: string, verify: Session['verify'], pin: string, stamp = browserWalletCredentialStamp()) {
  if (!/^[a-f0-9]{64}$/.test(owner)) throw Error('WALLET_LOCKED');
  const material = await importPINMaterial(pin);
  if (browserWalletCredentialStamp() !== stamp) throw Error('WALLET_LOCKED');
  session = { owner, verify, material, stamp }; changed();
}
export async function rotateBrowserWalletMaterial(pin: string) {
  const old = browserNormalSession();
  const material = await importPINMaterial(pin);
  assertBrowserNormalSession(old);
  const stamp = crypto.randomUUID();
  localStorage.setItem(STAMP_KEY, stamp);
  session = { owner: old.owner, verify: old.verify, material, stamp }; changed();
}
export function stopBrowserWalletSession() { session = null; changed(); }
export function browserNormalSession() {
  if (!session || session.stamp !== browserWalletCredentialStamp()) throw Error('WALLET_LOCKED');
  return { ...session, version };
}
export function browserSession() {
  if (!enabled) throw Error('WALLET_LOCKED');
  return browserNormalSession();
}
export function assertBrowserNormalSession(captured: ReturnType<typeof browserNormalSession>) {
  const current = browserNormalSession();
  if (current.owner !== captured.owner || current.version !== captured.version) throw Error('WALLET_LOCKED');
}
export function assertBrowserSession(captured: ReturnType<typeof browserSession>) {
  const current = browserSession();
  if (current.owner !== captured.owner || current.version !== captured.version) throw Error('WALLET_LOCKED');
}
