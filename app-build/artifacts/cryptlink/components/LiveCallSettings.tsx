import React, { useEffect, useState } from 'react';
import { AppText, Card, Notice } from '@/components/ui';
import { Pressable, Switch, View } from 'react-native';
import { useLanguage } from '@/providers/LanguageProvider';
import { useColors } from '@/hooks/useColors';
import { callPreferences } from '@/lib/live-calls/preferences';
import type { CallPreferences } from '@/lib/live-calls/state';

export function LiveCallSettings() {
  const { language } = useLanguage(); const c = useColors();
  const t = (de: string, en: string) => language === 'en' ? en : de;
  const [prefs, setPrefs] = useState<CallPreferences>(callPreferences.current());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    void callPreferences.load().then(v => { if (live) setPrefs(v); }).catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, []);
  const change = async (key: keyof CallPreferences, value: boolean) => {
    if (busy) return;
    setBusy(true); setError(false);
    try { await callPreferences.save({ ...prefs, [key]: value }); setPrefs(callPreferences.current()); }
    catch { setError(true); }
    finally { setBusy(false); }
  };
  const row = (key: keyof CallPreferences, de: string, en: string) =>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Pressable style={{ flex: 1 }} onPress={() => void change(key, !prefs[key])}><AppText literal>{t(de, en)}</AppText></Pressable>
      <Switch testID={`call-pref-${key}`} accessibilityLabel={t(de, en)} value={prefs[key]} disabled={busy}
        onValueChange={v => void change(key, v)} trackColor={{ true: c.primary, false: c.secondary }} />
    </View>;
  return <Card>
    <AppText literal variant="small" style={{ color: c.primary }}>{t('EXPERIMENTELL', 'EXPERIMENTAL')}</AppText>
    <AppText literal variant="label">{t('Audio- und Videoanrufe (P2P)', 'Audio and video calls (P2P)')}</AppText>
    <AppText literal style={{ color: c.mutedForeground }}>{t(
      'Die erste Version startet Anrufe über Push und verbindet danach direkt (P2P). Reine lokale Anrufe ohne Push werden noch nicht unterstützt. Beide Apps müssen nach dem Öffnen der Push-Mitteilung im Vordergrund sein. Experimentell; keine unabhängig geprüfte Anruf-Zertifizierung.',
      'The first version starts calls through Push, then connects directly (P2P). Local-only calls without Push are not supported yet. Both apps must be in the foreground after the push is opened. Experimental; not an independently certified call system.')}</AppText>
    {row('audio', 'Audioanrufe erlauben', 'Allow audio calls')}
    {row('video', 'Videoanrufe erlauben', 'Allow video calls')}
    {error && <Notice error>{t('Einstellung konnte nicht gespeichert werden. Erneut versuchen.', 'Setting could not be saved. Try again.')}</Notice>}
  </Card>;
}
