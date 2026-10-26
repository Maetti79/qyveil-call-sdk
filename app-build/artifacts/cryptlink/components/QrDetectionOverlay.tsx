import React, { useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { AppText } from '@/components/ui';
import { useColors } from '@/hooks/useColors';
import type { QrMarkerRect } from '@/lib/qr-detection';

const ARM = 18;
const W = 3;
const LABEL_H = 24;
const PAD = 4;

/** Detection-only marker. Not a verification, success or duplicate indicator. */
export function QrDetectionOverlay({ rect, label, testID }: { rect: QrMarkerRect | null; label: string; testID: string }) {
  const c = useColors();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize(s => (s.width === width && s.height === height ? s : { width, height }));
  };
  if (!rect) return null;
  const arm = Math.max(6, Math.min(ARM, rect.width / 2, rect.height / 2));
  const { x, y, width, height } = rect;
  const corner = (pos: object, top: boolean, left: boolean) => <View key={`${top}${left}`} style={[st.corner, pos, {
    width: arm, height: arm, borderColor: c.primary,
    borderTopWidth: top ? W : 0, borderBottomWidth: top ? 0 : W,
    borderLeftWidth: left ? W : 0, borderRightWidth: left ? 0 : W,
  }]} />;
  // Label: above the frame if room, else below, else inside the top edge.
  let top = y - LABEL_H - PAD;
  if (top < PAD) top = size.height && y + height + PAD + LABEL_H <= size.height ? y + height + PAD : y + PAD + W;
  if (size.height) top = Math.max(PAD, Math.min(top, size.height - LABEL_H - PAD));
  const alignRight = size.width > 0 && x + width / 2 > size.width / 2;
  const side = alignRight
    ? { right: Math.max(PAD, size.width - (x + width)) }
    : { left: Math.max(PAD, x) };
  return <View pointerEvents="none" onLayout={onLayout} style={StyleSheet.absoluteFill} testID={testID}>
    <View style={{ position: 'absolute', left: x, top: y, width, height }}>
      {corner({ left: 0, top: 0, borderTopLeftRadius: 6 }, true, true)}
      {corner({ right: 0, top: 0, borderTopRightRadius: 6 }, true, false)}
      {corner({ left: 0, bottom: 0, borderBottomLeftRadius: 6 }, false, true)}
      {corner({ right: 0, bottom: 0, borderBottomRightRadius: 6 }, false, false)}
    </View>
    <View style={[st.label, side, { top, height: LABEL_H, maxWidth: Math.max(60, size.width - 2 * PAD), backgroundColor: c.card, borderColor: c.primary }]}>
      <AppText literal variant="small" numberOfLines={1} style={{ color: c.foreground, fontWeight: '600' }}>{label}</AppText>
    </View>
  </View>;
}

const st = StyleSheet.create({
  corner: { position: 'absolute' },
  label: { position: 'absolute', justifyContent: 'center', paddingHorizontal: 8, borderRadius: 999, borderWidth: 1 },
});
