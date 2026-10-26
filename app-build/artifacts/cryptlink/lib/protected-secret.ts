// Drop the bridge's string reference even when parsing/decoding fails.
// The caller must overwrite the returned bytes immediately after synchronous crypto.
// This is best-effort cleanup, not a promise to erase JS string/GC copies.
export function takeProtectedSecret(
  grant: { payload: string },
  decode: (encoded: string) => Uint8Array,
): Uint8Array {
  try {
    const value = JSON.parse(grant.payload);
    if (!value || typeof value !== 'object' || Object.keys(value).join(',') !== 'secret' || typeof value.secret !== 'string') {
      throw new Error('Ungültiger geschützter Schlüsselinhalt.');
    }
    const secret = decode(value.secret);
    if (secret.length !== 32) {
      secret.fill(0);
      throw new Error('Ungültige Schlüssellänge.');
    }
    return secret;
  } finally { grant.payload = ''; }
}