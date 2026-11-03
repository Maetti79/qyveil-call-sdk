import { transferPreferences, type TransferPreferences } from './transfer-preferences';

export interface PairingPreferences { qr: boolean; local: boolean }

/** Legacy values are read only when creating the separate pairing snapshot. */
export function pairingPreferences(value?: PairingPreferences, legacy?: Partial<TransferPreferences>): PairingPreferences {
  if (value !== undefined) {
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || typeof value.qr !== 'boolean' || typeof value.local !== 'boolean') {
      throw new Error('Invalid pairing preferences');
    }
    return { qr: value.qr, local: value.local };
  }
  const previous = transferPreferences(legacy);
  return { qr: previous.qr, local: previous.local };
}
