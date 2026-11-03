import React, { useRef, useState } from 'react';
import { Switch, View } from 'react-native';
import { useVault } from '@/providers/VaultProvider';
import { useLanguage } from '@/providers/LanguageProvider';
import { pairingPreferences, type PairingPreferences } from '@/lib/pairing-preferences';
import { useColors } from '@/hooks/useColors';
import { useSecurityProfile } from '@/lib/security-profile';
import { AppText, Card, Notice } from './ui';
import { RemotePairingSettings } from './RemotePairingSettings';

export function PairingSettings() {
  const vault = useVault();
  const profile = useSecurityProfile();
  const { language } = useLanguage();
  const t = (de: string, en: string) => language === 'en' ? en : de;
  const c = useColors();
  const [busy, setBusy] = useState(false), [error, setError] = useState(false);
  const saving = useRef(false);
  const rawPrefs = pairingPreferences(vault.settings.pairing);
  const prefs = { ...rawPrefs, qr: profile.profile === 'paranoid' || rawPrefs.qr };
  async function change(key: keyof PairingPreferences, value: boolean) {
    if (saving.current || !vault.ready || profile.busy || (key === 'qr' && profile.profile === 'paranoid')) return;
    saving.current = true;
    setBusy(true); setError(false);
    try { await vault.saveSettings({ pairing: { ...prefs, [key]: value } }); }
    catch { setError(true); }
    finally { saving.current = false; setBusy(false); }
  }
  return <Card>
    <AppText literal variant="label">{t('Kopplung', 'Pairing')}</AppText>
    {([
      ['qr', 'QR-Code'],
      ['local', t('Phone-to-Phone · Lokal', 'Phone-to-Phone · Local')],
    ] as const).map(([key, label]) => <View key={key} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <AppText literal style={{ flex: 1 }}>{label}</AppText>
      <Switch testID={`pairing-setting-${key}`} accessibilityLabel={label}
        value={prefs[key]}
        disabled={busy || !vault.ready || profile.busy || (key === 'qr' && profile.profile === 'paranoid')}
        trackColor={{ false: c.border, true: c.primary }}
        onValueChange={value => void change(key, value)} />
    </View>)}
    {error && <Notice error>{t('Einstellung konnte nicht gespeichert werden. Erneut versuchen.', 'Setting could not be saved. Try again.')}</Notice>}
    <RemotePairingSettings embedded />
  </Card>;
}
