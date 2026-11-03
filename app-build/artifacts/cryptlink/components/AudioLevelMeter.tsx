import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { AppText } from '@/components/ui';
import { useColors } from '@/hooks/useColors';

const SEGMENTS = 16;
const HISTORY = 40;
const HEIGHT = 64;

// Live level from real WebRTC stats only. `level` undefined = unavailable (no fake bars).
// History is a bounded rolling window of real samples, kept only in memory while
// live and unmuted; it resets on mute/unavailable and on unmount (call end).
export function AudioLevelMeter({ label, level, tone, muted = false, unavailableText, mutedText, testID }: {
  label: string; level: number | undefined; tone: 'local' | 'remote'; muted?: boolean;
  unavailableText: string; mutedText: string; testID: string;
}) {
  const c = useColors();
  const color = tone === 'local' ? c.primary : c.receive;
  const known = typeof level === 'number' && Number.isFinite(level);
  const value = muted ? 0 : known ? Math.min(1, Math.max(0, level!)) : 0;
  const lit = muted || !known ? 0 : Math.ceil(Math.sqrt(value) * SEGMENTS);
  const pct = Math.round(value * 100);
  const text = muted ? mutedText : known ? `${pct}%` : unavailableText;
  const live = known && !muted;
  const history = useRef<number[]>([]);
  const latestLevel = useRef(0);
  latestLevel.current = Math.sqrt(value);
  const [, bump] = useState(0);
  useEffect(() => {
    history.current = [];
    if (!live) { bump(n => n + 1); return; }
    const sample = () => {
      history.current = [...history.current, latestLevel.current].slice(-HISTORY);
      bump(n => n + 1);
    };
    sample();
    // Sample-and-hold the actual reported level at a fixed rate. Silence must
    // push older speech out too; equal consecutive levels are not new audio.
    const timer = setInterval(sample, 250);
    return () => { clearInterval(timer); history.current = []; };
  }, [live, tone]);
  const samples = history.current;
  const pad = HISTORY - samples.length;
  return <View testID={testID} accessible accessibilityRole="progressbar"
    accessibilityLabel={label}
    accessibilityValue={known || muted ? { min: 0, max: 100, now: pct, text } : { text }}
    style={[st.panel, { backgroundColor: c.card, borderColor: live ? color + '66' : c.border }]}>
    <View style={st.head}>
      <Feather name={tone === 'local' ? (muted ? 'mic-off' : 'mic') : 'volume-2'} size={20} color={live ? color : c.mutedForeground} />
      <AppText literal variant="label" style={[st.label, { color: live ? color : c.foreground }]} numberOfLines={1}>{label}</AppText>
      <AppText literal variant="small" style={[st.value, { color: live ? color : c.mutedForeground }]} numberOfLines={1}>{text}</AppText>
    </View>
    <View testID={`${testID}-history`} style={st.wave}>
      {live || samples.length ? Array.from({ length: HISTORY }, (_, i) => {
        const v = i < pad ? 0 : samples[i - pad];
        const age = i < pad ? 0 : (i - pad + 1) / samples.length;
        return <View key={i} style={[st.stick, { height: Math.max(3, Math.round(v * HEIGHT)),
          backgroundColor: i < pad ? c.secondary : color, opacity: i < pad ? 1 : .35 + .65 * age }]} />;
      }) : <View style={[st.flat, { backgroundColor: c.secondary }]} />}
    </View>
    <View style={st.bars}>
      {Array.from({ length: SEGMENTS }, (_, i) =>
        <View key={i} style={[st.seg, { backgroundColor: i < lit ? color : c.secondary }]} />)}
    </View>
  </View>;
}

const st = StyleSheet.create({
  panel: { alignSelf: 'stretch', borderWidth: 1, borderRadius: 18, padding: 14, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 28 },
  label: { flex: 1 },
  value: { minWidth: 72, textAlign: 'right', fontVariant: ['tabular-nums'] },
  wave: { height: HEIGHT, flexDirection: 'row', alignItems: 'center', gap: 2, justifyContent: 'center' },
  stick: { flex: 1, borderRadius: 2 },
  flat: { flex: 1, height: 2, borderRadius: 1 },
  bars: { flexDirection: 'row', gap: 3, height: 6 },
  seg: { flex: 1, borderRadius: 2 },
});
