import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { AppText } from '@/components/ui';
import { useColors } from '@/hooks/useColors';
import type { Language } from '@/lib/translations';

const options = [
  { value: 'de' as const, label: 'Deutsch', flag: '🇩🇪' },
  { value: 'en' as const, label: 'English', flag: '🇬🇧' },
];

export function LanguageDropdown({ value, disabled, onChange }: {
  value: Language; disabled: boolean; onChange: (language: Language) => void;
}) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const selected = options.find(option => option.value === value)!;
  return <View style={{ gap: 6 }}>
    <Pressable testID="language-dropdown" accessibilityRole="button"
      accessibilityLabel={`${value === 'de' ? 'Sprache' : 'Language'}: ${selected.label}`}
      accessibilityState={{ expanded: open, disabled }} disabled={disabled}
      onAccessibilityEscape={() => setOpen(false)}
      onPress={() => setOpen(previous => !previous)}
      style={{ minHeight: 52, paddingHorizontal: 16, borderWidth: 1, borderColor: c.border,
        backgroundColor: c.secondary, borderRadius: 10, flexDirection: 'row', alignItems: 'center',
        justifyContent: 'space-between', opacity: disabled ? 0.5 : 1 }}>
      <AppText literal>{selected.flag}  {selected.label}</AppText>
      <Feather name={open ? 'chevron-up' : 'chevron-down'} size={18} color={c.primary} />
    </Pressable>
    {open && <View accessibilityRole="radiogroup" accessibilityLabel={value === 'de' ? 'Sprache' : 'Language'}
      style={{ borderWidth: 1, borderColor: c.border, borderRadius: 10, overflow: 'hidden' }}>
      {options.map(option => <Pressable key={option.value} testID={`language-${option.value}`}
        accessibilityRole="radio" accessibilityLabel={option.label}
        accessibilityState={{ checked: value === option.value, disabled }}
        disabled={disabled} onPress={() => {
          setOpen(false);
          if (option.value !== value) onChange(option.value);
        }}
        style={{ minHeight: 50, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center',
          justifyContent: 'space-between', backgroundColor: value === option.value ? c.secondary : c.card }}>
        <AppText literal>{option.flag}  {option.label}</AppText>
        {value === option.value && <Feather name="check" size={18} color={c.primary} />}
      </Pressable>)}
    </View>}
  </View>;
}
