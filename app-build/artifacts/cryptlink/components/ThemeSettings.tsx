import React, { useState } from 'react';
import { Pressable, Switch, View } from 'react-native';
import { AppText, Card, Notice, layout } from '@/components/ui';
import { useColors, useTheme, useThemeIconError } from '@/hooks/useColors';
import { useLanguage } from '@/providers/LanguageProvider';

/** Design toggle: Sand on, Navy off (default). Visual only. */
export function ThemeSettings() {
  const c = useColors(); const { theme, setTheme } = useTheme();
  const iconError = useThemeIconError();
  const { language } = useLanguage(); const en = language === 'en';
  const [busy, setBusy] = useState(false); const [error, setError] = useState(false);
  const sand = theme === 'sand';
  const toggle = (next: boolean) => {
    if (busy) return;
    setBusy(true); setError(false);
    void setTheme(next ? 'sand' : 'navy').catch(() => setError(true)).finally(() => setBusy(false));
  };
  const label = en ? 'Sand design' : 'Design Sand';
  return <Card>
    <AppText literal variant="label">Design</AppText>
    <Pressable testID="settings-theme-row" accessibilityRole="switch" accessibilityLabel={label}
      accessibilityState={{ checked: sand, disabled: busy }} disabled={busy} onPress={() => toggle(!sand)} style={layout.row}>
      <View style={{ flex: 1 }}>
        <AppText literal>{label}</AppText>
        <AppText literal variant="small">{sand ? (en ? 'On: Sand (light)' : 'An: Sand (hell)') : (en ? 'Off: Navy (default)' : 'Aus: Navy (Standard)')}</AppText>
      </View>
      <Switch testID="settings-theme-switch" value={sand} disabled={busy} onValueChange={toggle} accessibilityLabel={label}
        trackColor={{ false: c.input, true: c.primary }} thumbColor={c.background} ios_backgroundColor={c.input} />
    </Pressable>
    {error && <Notice error>{en ? 'Design could not be saved. Try again.' : 'Design konnte nicht gespeichert werden. Erneut versuchen.'}</Notice>}
    {iconError && <Notice error>{en
      ? 'Design saved. The app icon could not be changed.'
      : 'Design gespeichert. Das App-Icon konnte nicht geändert werden.'}</Notice>}
  </Card>;
}
