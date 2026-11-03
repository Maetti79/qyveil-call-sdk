import React from 'react';
import { textStyles } from '@/constants/typography';
import { StyleSheet, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { AppText, type Tone } from './ui';
import { useColors } from '@/hooks/useColors';

type Icon = React.ComponentProps<typeof Feather>['name'];

/** Type label derived only from the real filename extension / MIME type. */
export function fileKind(name: string, mime?: string): { label: string; icon: Icon } {
  const ext = /\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toUpperCase() ?? '';
  const m = (mime ?? '').toLowerCase();
  const icon: Icon = m.startsWith('image/') || ['JPG', 'JPEG', 'PNG', 'HEIC', 'GIF', 'WEBP'].includes(ext) ? 'image'
    : m.startsWith('audio/') || ['M4A', 'MP3', 'WAV', 'AAC'].includes(ext) ? 'music'
    : m.startsWith('video/') || ['MP4', 'MOV'].includes(ext) ? 'film'
    : ['ZIP', 'RAR', '7Z', 'TAR', 'GZ'].includes(ext) ? 'archive'
    : ['PDF', 'DOC', 'DOCX', 'TXT', 'RTF', 'MD', 'PAGES', 'ODT'].includes(ext) ? 'file-text'
    : ['XLS', 'XLSX', 'CSV', 'NUMBERS'].includes(ext) ? 'grid'
    : 'file';
  return { label: ext || (m.split('/')[1]?.toUpperCase() ?? ''), icon };
}

export function formatBytes(size: number, english: boolean) {
  const units = ['B', 'KiB', 'MiB', 'GiB'];
  let v = Math.max(0, size), u = 0;
  while (v >= 1024 && u < units.length - 1) { v /= 1024; u++; }
  const n = u === 0 ? String(Math.round(v)) : v.toFixed(v < 10 ? 1 : 0);
  return `${english ? n : n.replace('.', ',')} ${units[u]}`;
}

export function FileSummary({ name, size, type, english, tone }: { name: string; size: number; type?: string; english: boolean; tone?: Tone }) {
  const c = useColors();
  const accent = tone === 'receive' ? c.receive : c.primary;
  const kind = fileKind(name, type);
  const meta = [kind.label, formatBytes(size, english)].filter(Boolean).join(' · ');
  return <View testID="file-summary" style={st.row} accessible accessibilityLabel={`${name}, ${meta}`}>
    <View style={[st.icon, { borderColor: accent + '88', backgroundColor: c.secondary }]}>
      <Feather name={kind.icon} size={22} color={accent} />
      {!!kind.label && <AppText literal style={[st.ext, { color: accent }]} numberOfLines={1}>{kind.label.slice(0, 4)}</AppText>}
    </View>
    <View style={{ flex: 1, gap: 2 }}>
      <AppText literal selectable={false} style={st.name} numberOfLines={2}>{name}</AppText>
      <AppText literal variant="small" style={{ color: c.mutedForeground }}>{meta}</AppText>
    </View>
  </View>;
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 64 },
  icon: { width: 52, height: 60, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center', gap: 2 },
  ext: { fontSize: 9, lineHeight: 11, fontWeight: '700', letterSpacing: .5 },
  name: textStyles.body,
});
