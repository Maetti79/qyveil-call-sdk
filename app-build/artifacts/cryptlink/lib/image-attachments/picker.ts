import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { nativePrivacy } from '../guard';
import { resizedImageDimensions } from './crypto';
export async function pickImage(source: 'library' | 'camera' = 'library'): Promise<{ base64: string; width: number; height: number } | null> {
  if (Platform.OS !== 'web' && nativePrivacy?.imageReadingVersion?.() !== 1) throw new Error('New iOS build required');
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsMultipleSelection: false, exif: false };
  if (source === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) throw new Error('CAMERA_PERMISSION_DENIED');
  }
  const result = source === 'camera'
    ? await ImagePicker.launchCameraAsync(options)
    : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled) return null;
  const asset = result.assets[0];
  if (Platform.OS !== 'web') return nativePrivacy!.prepareImage!(asset.uri);
  const blob = await (await fetch(asset.uri)).blob();
  if (blob.size > 30 * 1024 * 1024) throw new Error('Source image too large');
  const bitmap = await createImageBitmap(blob);
  try {
    const { width, height } = resizedImageDimensions(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image processing unavailable');
    context.drawImage(bitmap, 0, 0, width, height);
    try {
      for (const quality of [0.8, 0.65, 0.5, 0.35, 0.2]) {
        const encoded = canvas.toDataURL('image/jpeg', quality).split(',')[1];
        if (encoded.length * 3 / 4 <= 1048576) return { base64: encoded, width, height };
      }
      throw new Error('Image too large');
    } finally { context.clearRect(0, 0, width, height); canvas.width = canvas.height = 0; }
  } finally { bitmap.close(); }
}
