import React, { useState } from 'react';
import { Linking } from 'react-native';
import { ReadingDurationSettings } from '@/components/ReadingDurationSettings';
import { useLanguage } from '@/providers/LanguageProvider';
import { KeyboardAwareScrollViewCompat as ScrollView } from '@/components/KeyboardAwareScrollViewCompat';
import { useVault } from '@/providers/VaultProvider';
import { useColors } from '@/hooks/useColors';
import { Action, AppText, Card, Notice, Screen, SettingsTypography, layout } from '@/components/ui';
import { Details } from '@/components/pairing/kit';
import { SecuritySettings } from '@/components/SecuritySettings';
import { hideRead, validReadingSetting as validReadSeconds } from '@/lib/reading';
import { automaticReadingAvailable } from '@/lib/ratchet-lab';
import { parallelPrivacyAvailable } from '@/lib/guard';
import { LanguageDropdown } from '@/components/LanguageDropdown';
import { InstalledBuildInfo } from '@/components/InstalledBuildInfo';
import { TransferSettings } from '@/components/TransferSettings';
import { PairingSettings } from '@/components/PairingSettings';
import { PanicPinSettings } from '@/components/PanicPinSettings';
import { LiveCallSettings } from '@/components/LiveCallSettings';
import { CallSDKTestSettings } from '@/components/CallSDKTestSettings';
import { CaptureProtectionSettings } from '@/components/CaptureProtectionSettings';
import { MapPreviewSettings } from '@/components/MapPreviewSettings';
import { SecurityProfileSettings } from '@/components/SecurityProfileSettings';
import { BackgroundAccessSettings } from '@/components/BackgroundAccessSettings';
import { WalletSettings } from '@/components/WalletSettings';
import { ThemeSettings } from '@/components/ThemeSettings';

type Status = { key: string; error: boolean; text: string } | null;

export default function SettingsScreen() {
  const vault = useVault(); const c = useColors();
  const { language, setLanguage } = useLanguage(); const en = language === 'en';
  const t = (de: string, english: string) => en ? english : de;
  const [readSeconds, setReadSeconds] = useState<number | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState<Status>(null);
  const run = async (key: string, fn: () => Promise<void>, success: string, fail: string) => {
    setBusy(key); setStatus(null);
    try { await fn(); setConfirm(false); setStatus({ key, error: false, text: success }); }
    catch { setStatus({ key, error: true, text: fail }); }
    finally { setBusy(''); }
  };
  const statusFor = (key: string) => status?.key === key ? <Notice error={status.error}>{status.text}</Notice> : null;
  const seconds = readSeconds ?? vault.settings.readSeconds ?? 15;
  const autoAvailable = automaticReadingAvailable && parallelPrivacyAvailable;

  return <SettingsTypography><Screen title={t('Einstellungen', 'Settings')} literalTitle bottom={false} material>
    <ScrollView contentContainerStyle={[layout.page, { paddingBottom: 110 }]} keyboardShouldPersistTaps="handled">
      <InstalledBuildInfo />
      <Action testID="transfer-onepager" secondary icon="external-link" label={t('Fragen? Hilfe auf qyveil.com', 'Questions? Help at qyveil.com')}
        onPress={() => { void Linking.openURL('https://qyveil.com').catch(() => setStatus({ key: 'website', error: true,
          text: t('Website konnte nicht geöffnet werden.', 'Could not open the website.') })); }} />
      {statusFor('website')}
      {vault.legacyBlocked && <Notice>{t('Ein älterer Datenbestand bleibt unverändert auf diesem Gerät. Sein Zugriff ist gesperrt; er wird nicht automatisch übernommen oder gelöscht.', 'An older data store remains unchanged on this device. Access is blocked; it is not automatically imported or deleted.')}</Notice>}
      <Card><AppText literal variant="label">{t('Sprache', 'Language')}</AppText>
        <LanguageDropdown value={language} disabled={!!busy} onChange={next =>
          void run('lang', () => setLanguage(next), next === 'de' ? 'Deutsch' : 'English',
            t('Sprache konnte nicht gespeichert werden. Erneut versuchen.', 'Could not save the language. Try again.'))} />
        {statusFor('lang')}
      </Card>
      <ThemeSettings />
      <SecurityProfileSettings />
      <TransferSettings section="messages" />
      <PairingSettings />
      <Card>
        <AppText literal variant="label">{t('Sicherheit', 'Security')}</AppText>
        <Details testID="settings-app-pin" title="App-PIN"><SecuritySettings embedded includePanic={false} /></Details>
        <Details testID="settings-panic-pin" title={t('Panik-PIN', 'Panic PIN')}><PanicPinSettings embedded /></Details>
        <Details testID="settings-screen-protection" title={t('Bildschirmschutz', 'Screen protection')}>
          <CaptureProtectionSettings embedded />
        </Details>
        <Details testID="settings-map-preview" title={t('Kartenvorschau', 'Map preview')}>
          <MapPreviewSettings embedded />
        </Details>
        <Details testID="settings-background-access" title={t('Hintergrundfreigabe', 'Background access')}>
          <BackgroundAccessSettings />
        </Details>
        <Details testID="settings-message-display" title={t('Nachrichtenanzeige', 'Message display')}>
        <ReadingDurationSettings value={seconds} disabled={!!busy} automaticAvailable={autoAvailable} english={en}
          onChange={value => { setReadSeconds(value); setStatus(null); }} />
        <AppText literal variant="small">{t('Aus: automatisch. Einmal- und Passwortnachrichten immer antippen; ohne Timer höchstens 15 Sekunden. App-Wechsel und Sperren verbergen Inhalte.',
          'Off: automatic. Always tap one-time and password messages; up to 15 seconds without a timer. Switching apps or locking hides content.')}</AppText>
        {!autoAvailable && <Notice>{t('Automatisches Lesen benötigt einen neuen iPhone-Build.', 'Automatic reading requires a new iPhone build.')}</Notice>}
        <Action testID="save-read-seconds" label={t('Anzeigedauer speichern', 'Save display time')} busy={busy === 'read'} disabled={!!busy || !validReadSeconds(seconds) || (seconds === 0 && !autoAvailable)}
          onPress={() => void run('read', async () => { hideRead(); await vault.saveSettings({ readSeconds: seconds }); setReadSeconds(null); },
            t('Anzeigedauer gespeichert.', 'Display time saved.'), t('Anzeigedauer konnte nicht gespeichert werden. Erneut versuchen.', 'Could not save the display duration. Try again.'))} />
        {statusFor('read')}
        </Details>
      </Card>
      <Card>
        <AppText literal variant="label">{t('Anrufe', 'Calls')}</AppText>
        <LiveCallSettings embedded />
        <Details testID="settings-diagnostics" title={t('Diagnose', 'Diagnostics')}><CallSDKTestSettings /></Details>
      </Card>
      <Card>
        <AppText literal variant="label">{t('Experimentell', 'Experimental')}</AppText>
        <WalletSettings />
        <TransferSettings section="audio" embedded />
      </Card>
      <Card><AppText literal variant="label">{t('Gerätedaten löschen', 'Delete device data')}</AppText>
        {confirm ? <>
          <Notice error>{t('App-PIN, alle Kontakte und Nachrichten – auch aus älteren Versionen – werden endgültig gelöscht. Danach müssen alle Personen neu hinzugefügt werden.',
            'App PIN, all contacts and messages – including from older versions – are permanently deleted. Afterwards everyone must be added again.')}</Notice>
          <Action testID="erase-confirm" label={t('Endgültig löschen', 'Delete permanently')} danger busy={busy === 'erase'} disabled={!!busy}
            onPress={() => void run('erase', vault.eraseEverything, t('Alles gelöscht.', 'Everything deleted.'), t('Löschen hat nicht geklappt. Nichts wurde automatisch zurückgesetzt. Erneut versuchen.', 'Deleting did not work. Nothing was reset automatically. Try again.'))} />
          <Action label={t('Abbrechen', 'Cancel')} secondary disabled={!!busy} onPress={() => setConfirm(false)} />
        </> : <Action testID="erase-all" label={t('Alle Daten löschen', 'Delete all data')} secondary danger icon="trash-2" disabled={!vault.available || !!busy} onPress={() => { setConfirm(true); setStatus(null); }} />}
        {statusFor('erase')}
      </Card>
      <AppText literal variant="small" style={{ color: c.mutedForeground, textAlign: 'center' }}>Qyveil</AppText>
    </ScrollView>
  </Screen></SettingsTypography>;
}
