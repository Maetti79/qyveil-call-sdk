import { Platform } from 'react-native';
import { base64 } from '@scure/base';
import { nativePrivacy } from '../guard';
import { MAX_FILE_BYTES, safeFileName } from './crypto';
export interface PickedFile { base64: string; name: string; size: number }
export async function pickFile(): Promise<PickedFile | null> {
  if (Platform.OS !== 'web') {
    if (nativePrivacy?.fileReadingVersion?.() !== 1 || !nativePrivacy.pickFile) throw new Error('NEW_BUILD_REQUIRED');
    const result = await nativePrivacy.pickFile();
    return result ? { ...result, name: safeFileName(result.name) } : null;
  }
  const file = await new Promise<File | null>(resolve => {
    const input = document.createElement('input'); input.type = 'file'; input.multiple = false;
    input.onchange = () => { resolve(input.files?.[0] ?? null); input.remove(); };
    input.oncancel = () => { resolve(null); input.remove(); };
    input.click();
  });
  if (!file) return null;
  if (file.size > MAX_FILE_BYTES) throw new Error('FILE_TOO_LARGE');
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    if (bytes.length > MAX_FILE_BYTES) throw new Error('FILE_TOO_LARGE');
    return { name: safeFileName(file.name), size: bytes.length, base64: base64.encode(bytes) };
  } finally { bytes.fill(0); }
}
