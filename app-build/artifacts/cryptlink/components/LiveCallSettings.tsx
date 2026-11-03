import React, { useEffect, useState } from 'react';
import { AppText, Card, Notice } from '@/components/ui';
import { Pressable, Switch, View } from 'react-native';
import { useLanguage } from '@/providers/LanguageProvider';
import { useColors } from '@/hooks/useColors';
import { callPreferences } from '@/lib/live-calls/preferences';
import type { CallPreferences } from '@/lib/live-calls/state';
import { useSecurityProfile } from '@/lib/security-profile';

export function LiveCallSettings({ embedded = false }: { embedded?: boolean }) {
  const profile = useSecurityProfile();
  const { language } = useLanguage(); const c = useColors();
  const t = (de: string, en: string) => language === 'en' ? en : de;
  const [prefs, setPrefs] = useState<CallPreferences>(callPreferences.current());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    void callPreferences.load().then(v => { if (live) setPrefs(v); }).catch(() => { if (live) setError(true); });
    const unsubscribe = callPreferences.subscribe(() => { if (live) setPrefs(callPreferences.current()); });
    return () => { live = false; unsubscribe(); };
  }, []);
  const change = async (key: keyof CallPreferences, value: boolean) => {
    if (busy || !profile.rules.calls) return;
    setBusy(true); setError(false);
    try { await callPreferences.save({ ...prefs, [key]: value }); setPrefs(callPreferences.current()); }
    catch { setError(true); }
    finally { setBusy(false); }
  };
  const row = (key: keyof CallPreferences, de: string, en: string) =>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Pressable style={{ flex: 1 }} onPress={() => void change(key, !prefs[key])}><AppText literal>{t(de, en)}</AppText></Pressable>
      <Switch testID={`call-pref-${key}`} accessibilityLabel={t(de, en)} value={profile.rules.calls && prefs[key]} disabled={busy || !profile.rules.calls}
        onValueChange={v => void change(key, v)} trackColor={{ true: c.primary, false: c.secondary }} />
    </View>;
  const Container = embedded ? View : Card;
  return <Container style={{ gap: 12 }}>
    {!embedded && <AppText literal variant="label">{t('Anrufe', 'Calls')}</AppText>}
    {!profile.rules.calls && <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Im Profil Paranoid nicht verfügbar.', 'Unavailable in the Paranoid profile.')}</AppText>}
    {row('audio', 'Audioanrufe', 'Audio calls')}
    {row('video', 'Videoanrufe', 'Video calls')}
    {error && <Notice error>{t('Einstellung konnte nicht gespeichert werden. Erneut versuchen.', 'Setting could not be saved. Try again.')}</Notice>}
  </Container>;
}
