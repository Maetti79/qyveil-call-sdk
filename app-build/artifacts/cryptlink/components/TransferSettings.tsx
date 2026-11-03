import React, { useState } from 'react';
import { Linking, Platform, Switch, View } from 'react-native';
import { useVault } from '@/providers/VaultProvider';
import { useLanguage } from '@/providers/LanguageProvider';
import { useColors } from '@/hooks/useColors';
import { Action, AppText, Card, Notice } from '@/components/ui';
import { transferPreferences, type TransferPreferences } from '@/lib/transfer-preferences';
import { backgroundStatus, setBackgroundEnabled, requestPushPermission, openBackgroundSettings } from '@/lib/transport/background';
import { BackgroundTransportSettings } from '@/components/BackgroundTransportSettings';
import { transportService } from '@/lib/transport/service';
import { defaultTransportOrigin } from '@/lib/transport/default-origin';
import { useSecurityProfile } from '@/lib/security-profile';
import { Details } from '@/components/pairing/kit';

export function TransferSettings({ section = 'all', embedded = false }: { section?: 'all' | 'messages' | 'audio'; embedded?: boolean }) {
  const vault = useVault(), c = useColors();
  const { language } = useLanguage();
  const t = (de: string, en: string) => language === 'en' ? en : de;
  const profile = useSecurityProfile();
  const rawPrefs = transferPreferences(vault.settings.transfers);
  const prefs = { ...rawPrefs, audio: profile.rules.audioEncoding && rawPrefs.audio,
    qr: profile.rules.messageQr && rawPrefs.qr };
  const [busy, setBusy] = useState(false), [error, setError] = useState(false);
  const [pushNote, setPushNote] = useState<'' | 'denied' | 'update' | 'route' | 'active'>('');
  async function change(key: keyof TransferPreferences, value: boolean) {
    if (busy || profile.busy || (key === 'audio' && !profile.rules.audioEncoding) || (key === 'qr' && !profile.rules.messageQr)) return;
    setBusy(true); setError(false);
    if (key === 'push') setPushNote('');
    try {
      if (key === 'pull') {
        transportService.notePull(value);
        if (value) await transportService.prepareAutomatic(defaultTransportOrigin());
      }
      if (key === 'push' && value && Platform.OS === 'ios') {
        const pre = await backgroundStatus();
        if (!pre || pre.notificationFeatures !== true || pre.automaticSetup !== true || !pre.available) { setPushNote('update'); return; }
        const perm = String(await requestPushPermission());
        if (!['authorized', 'provisional', 'ephemeral'].includes(perm)) { setPushNote('denied'); return; }
        await transportService.prepareAutomatic(defaultTransportOrigin());
        const st = await backgroundStatus();
        if (!st || st.notificationFeatures !== true) setPushNote('update');
        else if (st.canRegister) { await setBackgroundEnabled(true); setPushNote('active'); }
        else setPushNote('route');
        await vault.saveSettings({ transfers: { ...rawPrefs, push: true } });
        await transportService.synchronizeAutomatic();
        return;
      }
      // Opt-out must stop native reception too, not just hide the foreground UI.
      if (key === 'push' && !value) {
        transportService.noteRegistration(false);
        if (await backgroundStatus()) await setBackgroundEnabled(false);
      }
      await vault.saveSettings({ transfers: { ...rawPrefs, [key]: value } });
    }
    catch { if (key === 'pull') transportService.notePull(rawPrefs.pull); setError(true); }
    finally { setBusy(false); }
  }
  const Container = embedded ? View : Card;
  return <Container style={{ gap: 12 }}>
    {!embedded && <AppText literal variant="label">{t('Übertragungswege', 'Transfer methods')}</AppText>}
    {([
      ['qr', t('QR-Code', 'QR code')],
      ['local', t('Phone-to-Phone · Lokal', 'Phone-to-Phone · Local')],
      ['push', t('Push → P2P · Remote', 'Push → P2P · Remote')],
      ['pull', t('Pull → P2P · Remote', 'Pull → P2P · Remote')],
      ['audio', section === 'audio' ? t('Audioübertragung & Audiokopplung', 'Audio transfer & pairing') : t('Audioübertragung', 'Audio transfer')],
    ] as const).filter(([key]) => section === 'all' || (section === 'audio' ? key === 'audio' : key !== 'audio')).map(([key, label]) => <View key={key} style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <AppText literal style={{ flex: 1 }}>{label}</AppText>
        <Switch testID={`transfer-setting-${key}`} accessibilityLabel={label} value={prefs[key]}
          disabled={busy || profile.busy || (key === 'audio' && !profile.rules.audioEncoding) || (key === 'qr' && !profile.rules.messageQr) || (key === 'push' && Platform.OS !== 'ios')} onValueChange={value => void change(key, value)}
          trackColor={{ false: c.border, true: c.primary }} />
      </View>
    </View>)}
    {pushNote === 'denied' && <Notice error>{t('Mitteilungen sind nicht erlaubt. Push bleibt aus. Erlaube Mitteilungen in den iPhone-Einstellungen.', 'Notifications are not allowed. Push stays off. Allow notifications in iPhone settings.')}</Notice>}
    {pushNote === 'denied' && <Action testID="push-open-settings" secondary icon="settings" label={t('iPhone-Einstellungen öffnen', 'Open iPhone settings')}
      onPress={() => { void openBackgroundSettings().catch(() => { void Linking.openSettings().catch(() => setError(true)); }); }} />}
    {pushNote === 'update' && <Notice error>{t('Dieser Build unterstützt die neuen Mitteilungen nicht. Update erforderlich; Push wurde nicht aktiviert.', 'This build lacks the new notification support. Update required; Push was not enabled.')}</Notice>}
    {pushNote === 'route' && <Notice>{t('Mitteilungen erlaubt. Verifiziere einen Kontakt per QR; die Einrichtung startet danach automatisch.', 'Notifications allowed. Verify a contact by QR; setup then starts automatically.')}</Notice>}
    {pushNote === 'active' && <Notice>{t('Registrierung gestartet. Der bestätigte Status erscheint unten. Die andere Person muss Push ebenfalls aktivieren.', 'Registration started. Confirmed status appears below. The other person must enable Push too.')}</Notice>}
    {error && <Notice error>{t('Einrichtung konnte nicht vollständig bestätigt werden. Status prüfen und erneut versuchen.', 'Setup could not be fully confirmed. Check the status and try again.')}</Notice>}
    {section !== 'audio' && Platform.OS === 'ios' && prefs.push && <Details title={t('Push-Status', 'Push status')}>
      <BackgroundTransportSettings t={t} ready managed disabled={busy} />
    </Details>}
  </Container>;
}
