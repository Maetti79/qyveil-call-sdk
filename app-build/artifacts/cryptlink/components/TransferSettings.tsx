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

export function TransferSettings() {
  const vault = useVault(), c = useColors();
  const { language } = useLanguage();
  const t = (de: string, en: string) => language === 'en' ? en : de;
  const prefs = transferPreferences(vault.settings.transfers);
  const [busy, setBusy] = useState(false), [error, setError] = useState(false);
  const [pushNote, setPushNote] = useState<'' | 'denied' | 'update' | 'route' | 'active'>('');
  async function change(key: keyof TransferPreferences, value: boolean) {
    if (busy) return;
    setBusy(true); setError(false);
    if (key === 'push') setPushNote('');
    try {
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
        await vault.saveSettings({ transfers: { ...prefs, push: true } });
        await transportService.synchronizeAutomatic();
        return;
      }
      // Opt-out must stop native reception too, not just hide the foreground UI.
      if (key === 'push' && !value) {
        transportService.noteRegistration(false);
        if (await backgroundStatus()) await setBackgroundEnabled(false);
      }
      await vault.saveSettings({ transfers: { ...prefs, [key]: value } });
    }
    catch { setError(true); }
    finally { setBusy(false); }
  }
  return <Card>
    <AppText literal variant="label">{t('Übertragungswege', 'Transfer methods')}</AppText>
    <AppText literal variant="small">{t('QR, lokal und Audio gelten für Nachrichten und Pairing. Push ist für bereits verifizierte Kontakte. Teilen und Einfügen bleiben verfügbar.', 'QR, local and Audio apply to messages and pairing. Push is for already verified contacts. Share and Paste remain available.')}</AppText>
    {([
      ['qr', t('QR-Code', 'QR code'), ''],
      ['local', 'Phone-2-Phone (local)', t('Lokales Pairing erfordert weiterhin die QR-Verifikation.', 'Local pairing still requires QR verification.')],
      ['push', 'Push', t('Kontakt per QR verifizieren, dann auf beiden iPhones Push aktivieren. Die sichere Einrichtung erfolgt automatisch. Qyveil und Apple verarbeiten Übertragungsmetadaten, keine Klartextnachrichten.', 'Verify the contact by QR, then enable Push on both iPhones. Secure setup is automatic. Qyveil and Apple process transport metadata, never plaintext messages.')],
      ['audio', 'Audio', t('BulkPHY · 0,6–10 kHz. Play läuft in Schleife. Listen endet beim Empfang oder Stoppen. Pairing erfordert QR-Verifikation. Auf iOS ist ein neuer Build erforderlich.', 'BulkPHY · 0.6–10 kHz. Play loops. Listen stops on receipt or Stop. Pairing requires QR verification. iOS requires a new build.')],
    ] as const).map(([key, label, hint]) => <View key={key} style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <AppText literal style={{ flex: 1 }}>{label}</AppText>
        <Switch testID={`transfer-setting-${key}`} accessibilityLabel={label} value={prefs[key]}
          disabled={busy || (key === 'push' && Platform.OS !== 'ios')} onValueChange={value => void change(key, value)}
          trackColor={{ false: c.border, true: c.primary }} />
      </View>
      {!!hint && <AppText literal variant="small" style={{ color: c.mutedForeground }}>{hint}</AppText>}
      {key === 'push' && Platform.OS !== 'ios' && <AppText literal variant="small">{t('Push-Mitteilungen benötigen die native iOS-App. Andere Übertragungswege bleiben verfügbar.', 'Push notifications require the native iOS app. Other transfer methods remain available.')}</AppText>}
    </View>)}
    {pushNote === 'denied' && <Notice error>{t('Mitteilungen sind nicht erlaubt. Push bleibt aus. Erlaube Mitteilungen in den iPhone-Einstellungen.', 'Notifications are not allowed. Push stays off. Allow notifications in iPhone settings.')}</Notice>}
    {pushNote === 'denied' && <Action testID="push-open-settings" secondary icon="settings" label={t('iPhone-Einstellungen öffnen', 'Open iPhone settings')}
      onPress={() => { void openBackgroundSettings().catch(() => { void Linking.openSettings().catch(() => setError(true)); }); }} />}
    {pushNote === 'update' && <Notice error>{t('Dieser Build unterstützt die neuen Mitteilungen nicht. Update erforderlich; Push wurde nicht aktiviert.', 'This build lacks the new notification support. Update required; Push was not enabled.')}</Notice>}
    {pushNote === 'route' && <Notice>{t('Mitteilungen erlaubt. Verifiziere einen Kontakt per QR; die Einrichtung startet danach automatisch.', 'Notifications allowed. Verify a contact by QR; setup then starts automatically.')}</Notice>}
    {pushNote === 'active' && <Notice>{t('Registrierung gestartet. Der bestätigte Status erscheint unten. Die andere Person muss Push ebenfalls aktivieren.', 'Registration started. Confirmed status appears below. The other person must enable Push too.')}</Notice>}
    {error && <Notice error>{t('Einrichtung konnte nicht vollständig bestätigt werden. Status prüfen und erneut versuchen.', 'Setup could not be fully confirmed. Check the status and try again.')}</Notice>}
    {Platform.OS === 'ios' && prefs.push && <BackgroundTransportSettings t={t} ready managed disabled={busy} />}
    <Action testID="transfer-onepager" secondary icon="external-link" label={t('Über Qyveil · Website', 'About Qyveil · Website')}
      onPress={() => { void Linking.openURL('https://qyveil.com').catch(() => setError(true)); }} />
  </Card>;
}
