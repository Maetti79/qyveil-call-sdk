/** Shared transport choices; Push requires an established, verified contact. */
export interface TransferPreferences { qr: boolean; local: boolean; push: boolean; audio: boolean }
export const DEFAULT_TRANSFERS: Readonly<TransferPreferences> = { qr: true, local: true, push: false, audio: false };
export function transferPreferences(value?: Partial<TransferPreferences>): TransferPreferences {
  return {
    qr: typeof value?.qr === 'boolean' ? value.qr : true,
    local: typeof value?.local === 'boolean' ? value.local : true,
    push: typeof value?.push === 'boolean' ? value.push : false,
    audio: typeof value?.audio === 'boolean' ? value.audio : false,
  };
}
