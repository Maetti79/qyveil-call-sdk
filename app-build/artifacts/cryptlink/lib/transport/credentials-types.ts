import type { DeviceIdentity, TransportProof } from '@workspace/transport-protocol';

/** No PIN, message key, plaintext or raw signing-key API is part of this boundary. */
export interface TransportCredentials {
  create(): Promise<DeviceIdentity>;
  current(): Promise<DeviceIdentity | null>;
  proof(identity: DeviceIdentity, method: string, path: string, body: string): Promise<TransportProof>;
  erase(): Promise<void>;
}
