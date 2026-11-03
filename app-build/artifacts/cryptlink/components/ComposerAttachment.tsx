import React from 'react';
import { Pressable, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { AppText } from './ui';
import { useColors } from '@/hooks/useColors';

export type ComposerAttachmentValue =
  | { base64: string; width: number; height: number }
  | { base64: string; name: string; voice?: boolean; duration?: number };

function clock(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Staged attachment shown inside the composer capsule in place of the text input. Presentation only. */
export function ComposerAttachment({ attachment, disabled, english, onRemove }: {
  attachment: ComposerAttachmentValue; disabled: boolean; english: boolean; onRemove: () => void;
}) {
  const c = useColors();
  const t = (de: string, en: string) => english ? en : de;
  const kib = Math.max(1, Math.ceil(attachment.base64.length * 3 / 4096));
  let icon: 'image' | 'mic' | 'file';
  let label: string;
  let detail: string;
  if ('width' in attachment) {
    icon = 'image'; label = t('Bild', 'Image');
    detail = `${attachment.width} × ${attachment.height} · ${kib} KiB`;
  } else if (attachment.voice) {
    icon = 'mic'; label = t('Sprachnachricht', 'Voice message');
    detail = typeof attachment.duration === 'number' ? `${clock(attachment.duration)} · ${kib} KiB` : `${kib} KiB`;
  } else {
    icon = 'file'; label = attachment.name || t('Datei', 'File');
    detail = `${t('Datei', 'File')} · ${kib} KiB`;
  }
  return <View testID="composer-attachment" accessible={false}
    style={{ flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 4 }}>
    <View style={{ width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: c.secondary }}>
      <Feather name={icon} size={16} color={c.primary} />
    </View>
    <View accessible accessibilityLabel={`${label}, ${detail}`} style={{ flex: 1, minWidth: 0 }}>
      <AppText literal numberOfLines={1} ellipsizeMode="middle" variant="label">{label}</AppText>
      <AppText literal variant="small" numberOfLines={1} style={{ color: c.mutedForeground }}>{detail}</AppText>
    </View>
    <Pressable testID="composer-attachment-remove" accessibilityRole="button"
      accessibilityLabel={t('Anhang entfernen', 'Remove attachment')} accessibilityState={{ disabled }}
      disabled={disabled} onPress={onRemove}
      style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', opacity: disabled ? .38 : pressed ? .6 : 1 })}>
      <Feather name="x" size={18} color={c.mutedForeground} />
    </Pressable>
  </View>;
}
