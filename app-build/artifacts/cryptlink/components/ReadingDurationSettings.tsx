import React, { useState } from 'react';
import { Pressable, Switch, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { AppText } from './ui';

export const readingDurations = [1, 2, 5, 10, 15, 30, 60, 120, 300] as const;
const label = (seconds: number) => seconds >= 60 ? `${seconds / 60} min` : `${seconds} s`;

export function ReadingDurationSettings({ value, disabled, automaticAvailable, english, onChange }: {
  value: number; disabled: boolean; automaticAvailable: boolean; english: boolean;
  onChange: (seconds: number) => void;
}) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const [lastTimed, setLastTimed] = useState(value || 15);
  const enabled = value > 0;
  const title = english ? 'Display duration' : 'Anzeigedauer';
  return <View style={{ gap: 12 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <AppText literal style={{ flex: 1 }}>{title}</AppText>
      <Switch testID="reading-duration-toggle" accessibilityLabel={title} value={enabled}
        disabled={disabled || (enabled && !automaticAvailable)}
        trackColor={{ false: c.input, true: c.primary }}
        onValueChange={next => {
          setOpen(false);
          if (!next) setLastTimed(value);
          onChange(next ? lastTimed : 0);
        }} />
    </View>
    {enabled && <>
      <Pressable testID="reading-duration-dropdown" accessibilityRole="button"
        accessibilityLabel={`${title}: ${label(value)}`}
        accessibilityState={{ expanded: open, disabled }} disabled={disabled}
        onAccessibilityEscape={() => setOpen(false)} onPress={() => setOpen(previous => !previous)}
        style={{ minHeight: 52, paddingHorizontal: 16, borderRadius: 10, borderWidth: 1,
          borderColor: c.border, backgroundColor: c.secondary, flexDirection: 'row',
          alignItems: 'center', justifyContent: 'space-between' }}>
        <AppText literal>{label(value)}</AppText>
        <Feather name={open ? 'chevron-up' : 'chevron-down'} size={18} color={c.primary} />
      </Pressable>
      {open && <View accessibilityRole="radiogroup" accessibilityLabel={title}
        style={{ borderWidth: 1, borderColor: c.border, borderRadius: 10, overflow: 'hidden' }}>
        {readingDurations.map(seconds => <Pressable key={seconds} testID={`reading-duration-${seconds}`}
          accessibilityRole="radio" accessibilityLabel={label(seconds)} disabled={disabled}
          accessibilityState={{ checked: value === seconds, disabled }}
          onPress={() => { setOpen(false); setLastTimed(seconds); onChange(seconds); }}
          style={{ minHeight: 48, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center',
            justifyContent: 'space-between', backgroundColor: value === seconds ? c.secondary : c.card }}>
          <AppText literal>{label(seconds)}</AppText>
          {value === seconds && <Feather name="check" size={18} color={c.primary} />}
        </Pressable>)}
      </View>}
    </>}
  </View>;
}
