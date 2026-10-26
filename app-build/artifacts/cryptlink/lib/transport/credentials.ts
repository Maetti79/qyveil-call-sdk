import { requireOptionalNativeModule } from 'expo';
import { assertRequestTarget, parseIdentity, proofHeaders, type DeviceIdentity, type TransportProof } from '@workspace/transport-protocol';
import type { TransportCredentials } from './credentials-types';

interface NativeCredentials {
  credentialsVersion(): number;
  transportIdentity(create: boolean): Promise<DeviceIdentity | null>;
  transportProof(publicKey: string, method: string, path: string, body: string): Promise<TransportProof>;
  transportEraseIdentity(): Promise<void>;
  transportLoadState(): Promise<string>;
  transportSaveState(text: string): Promise<void>;
}
function native(): NativeCredentials {
  const module = requireOptionalNativeModule<NativeCredentials>('QyveilTransportCredentials');
  if (module?.credentialsVersion() !== 1) throw new Error('This native build has no transport credentials');
  return module;
}
export const transportAvailable = requireOptionalNativeModule<NativeCredentials>('QyveilTransportCredentials')?.credentialsVersion?.() === 1;
export const transportCredentials: TransportCredentials = {
  async create() { return parseIdentity(await native().transportIdentity(true)); },
  async current() {
    const value = await native().transportIdentity(false);
    return value === null ? null : parseIdentity(value);
  },
  async proof(identity, method, path, body) {
    assertRequestTarget(method, path);
    const proof = await native().transportProof(identity.publicKey, method, path, body);
    proofHeaders(proof);
    if (proof.address !== identity.address) throw new Error('Transport identity changed');
    return proof;
  },
  async erase() { await native().transportEraseIdentity(); },
};
export async function loadTransportState(): Promise<string> { return native().transportLoadState(); }
export async function saveTransportState(text: string): Promise<void> { await native().transportSaveState(text); }
