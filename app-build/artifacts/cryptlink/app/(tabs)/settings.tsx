import React, { useState } from 'react';
import { TextInput } from '@/components/LocalizedTextInput';
import { useLanguage } from '@/providers/LanguageProvider';
import { KeyboardAwareScrollViewCompat as ScrollView } from '@/components/KeyboardAwareScrollViewCompat';
import { useVault } from '@/providers/VaultProvider';
import { useColors } from '@/hooks/useColors';
import { Action, AppText, Card, Notice, Screen, layout } from '@/components/ui';
import { SecuritySettings } from '@/components/SecuritySettings';
import { hideRead, validReadingSetting as validReadSeconds } from '@/lib/reading';
import { automaticReadingAvailable } from '@/lib/ratchet-lab';
import { parallelPrivacyAvailable } from '@/lib/guard';
import { LanguageDropdown } from '@/components/LanguageDropdown';
import { InstalledBuildInfo } from '@/components/InstalledBuildInfo';
import { TransferSettings } from '@/components/TransferSettings';
import { LiveCallSettings } from '@/components/LiveCallSettings';
import { CallSDKTestSettings } from '@/components/CallSDKTestSettings';

type Status = { key: string; error: boolean; text: string } | null;

export default function SettingsScreen() {
  const vault = useVault(); const c = useColors();
  const { language, setLanguage } = useLanguage(); const en = language === 'en';
  const t = (de: string, english: string) => en ? english : de;
  const [readSeconds, setReadSeconds] = useState<string | null>(null);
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
  const secondsInput = readSeconds ?? String(vault.settings.readSeconds ?? 15);
  const seconds = secondsInput.trim() === '' ? NaN : Number(secondsInput);
  const autoAvailable = automaticReadingAvailable && parallelPrivacyAvailable;

  return <Screen title={t('Einstellungen', 'Settings')} literalTitle bottom={false}>
    <ScrollView contentContainerStyle={[layout.page, { paddingBottom: 110 }]} keyboardShouldPersistTaps="handled">
      <AppText literal variant="title">{t('Auf deinem Gerät.\nUnter deiner Kontrolle.', 'On your device.\nUnder your control.')}</AppText>
      <InstalledBuildInfo />
      {vault.legacyBlocked && <Notice>{t('Ein älterer Datenbestand bleibt unverändert auf diesem Gerät. Sein Zugriff ist gesperrt; er wird nicht automatisch übernommen oder gelöscht.', 'An older data store remains unchanged on this device. Access is blocked; it is not automatically imported or deleted.')}</Notice>}
      <Card><AppText literal variant="label">{t('Sprache', 'Language')}</AppText>
        <LanguageDropdown value={language} disabled={!!busy} onChange={next =>
          void run('lang', () => setLanguage(next), next === 'de' ? 'Deutsch' : 'English',
            t('Sprache konnte nicht gespeichert werden. Erneut versuchen.', 'Could not save the language. Try again.'))} />
        {statusFor('lang')}
      </Card>
      <TransferSettings />
      <SecuritySettings />
      <LiveCallSettings />
      <CallSDKTestSettings />
      <Card><AppText literal variant="small" style={{ color: c.primary }}>{t('PRIVATES LESEN', 'PRIVATE READING')}</AppText>
        <AppText literal variant="label">{t('Nachrichtenanzeige', 'Message display')}</AppText>
        <AppText literal style={{ color: c.mutedForeground }}>{t('0: normale Nachrichten automatisch und ohne Zeitlimit anzeigen. 1–30: eine Nachricht nach Antippen für diese Anzahl Sekunden. Einmalige und passwortgeschützte Nachrichten brauchen immer einen Tap; bei 0 bleiben sie nach dem Öffnen höchstens 15 Sekunden sichtbar. App-Wechsel, Sperren und Navigation verbergen Nachrichten.',
          '0: show ordinary messages automatically, without a timer. 1–30: tap to show one message for that many seconds. One-time and password-protected messages always require a tap; at 0 they remain visible for up to 15 seconds after opening. Switching apps, locking and navigation hide messages.')}</AppText>
        {!autoAvailable && <Notice>{t('Automatisches Lesen benötigt einen neuen iPhone-Build. 1–30 Sekunden bleiben verfügbar.', 'Automatic reading requires a new iPhone build. 1–30 seconds remain available.')}</Notice>}
        <TextInput testID="read-seconds" accessibilityLabel={t('Anzeigedauer in Sekunden', 'Display time in seconds')} keyboardType="number-pad" maxLength={2}
          value={readSeconds ?? String(vault.settings.readSeconds ?? 15)} onChangeText={v => { setReadSeconds(v); setStatus(null); }}
          style={[layout.input, { color: c.foreground, borderColor: c.input }]} />
        <Action testID="save-read-seconds" label={t('Anzeigedauer speichern', 'Save display time')} busy={busy === 'read'} disabled={!!busy || !validReadSeconds(seconds) || (seconds === 0 && !autoAvailable)}
          onPress={() => void run('read', async () => { hideRead(); await vault.saveSettings({ readSeconds: seconds }); setReadSeconds(null); },
            t('Anzeigedauer gespeichert.', 'Display time saved.'), t('Nicht gespeichert. Eine Zahl von 0 bis 30 eingeben und erneut speichern.', 'Not saved. Enter a number from 0 to 30 and save again.'))} />
        {statusFor('read')}
        <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Die Anzeige wird durch die App gesteuert. Das ist keine Garantie gegen Bildschirmaufnahmen oder ein kompromittiertes Gerät.',
          'The display is controlled by the app. This is no guarantee against screen recording or a compromised device.')}</AppText>
      </Card>
      <Card><AppText literal variant="label">{t('Alle Daten auf diesem Gerät löschen', 'Delete all data on this device')}</AppText>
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
  </Screen>;
}
