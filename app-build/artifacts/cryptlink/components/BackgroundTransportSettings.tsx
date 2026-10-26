import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Platform, View } from 'react-native';
import { Action, Notice } from '@/components/ui';
import { backgroundStatus, setBackgroundEnabled, openBackgroundSettings, requestPushPermission, retryBackgroundRegistration, testPushNotification, testRemotePushNotification, type BackgroundStatus } from '@/lib/transport/background';
import type { Tr } from '@/components/pairing/kit';

/** Installation-wide opt-in. Never asks for PIN or notification message text. */
const granted = (p?: string) => p === 'authorized' || p === 'provisional' || p === 'ephemeral';

export function BackgroundTransportSettings({ t, ready, disabled, managed = false }: { t: Tr; ready: boolean; disabled: boolean; managed?: boolean }) {
  const [status, setStatus] = useState<BackgroundStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [denied, setDenied] = useState(false);
  const [testDone, setTestDone] = useState(false);
  const [remote, setRemote] = useState<'' | 'ok' | 'rejected' | 'fail'>('');
  const reload = useCallback(async () => {
    try { setStatus(await backgroundStatus()); setLoadError(false); }
    catch { setLoadError(true); }
  }, []);
  useEffect(() => {
    void reload();
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void reload(); });
    const timer = setInterval(() => { if (AppState.currentState === 'active') void reload(); }, 4000);
    return () => { subscription.remove(); clearInterval(timer); };
  }, [reload]);
  if (!status) return null;
  const perm = status.notificationPermission;
  const stale = status.notificationFeatures !== true || (managed && status.automaticSetup !== true);
  const pDenied = denied || perm === 'denied';
  const stage = (ok: boolean | undefined) => ok ? 'ok' : status.state.toLowerCase().includes('error') ? 'err' : 'pending';
  const label = (k: string) => k === 'ok' ? t('bestätigt', 'confirmed') : k === 'err' ? t('Fehler', 'error') : t('ausstehend', 'pending');
  async function toggle() {
    if (!status) return;
    if (busy) return;
    setBusy(true); setError(false); setDenied(false);
    try {
      if (!status.enabled && Platform.OS === 'ios') {
        const perm = String(await requestPushPermission());
        if (!granted(perm)) { setDenied(true); await reload(); return; }
      }
      await setBackgroundEnabled(!status.enabled); await reload();
    }
    catch { setError(true); }
    finally { setBusy(false); }
  }
  async function check() {
    if (busy) return;
    setBusy(true); setError(false);
    try { await retryBackgroundRegistration(); await reload(); }
    catch { setError(true); }
    finally { setBusy(false); }
  }
  async function testRemote() {
    if (busy) return;
    setBusy(true); setError(false); setRemote(''); setTestDone(false);
    try { const r = await testRemotePushNotification(); setRemote(r.providerAccepted ? 'ok' : 'rejected'); }
    catch { setRemote('fail'); }
    finally { setBusy(false); }
  }
  async function test() {
    if (busy) return;
    setBusy(true); setError(false); setTestDone(false); setRemote('');
    try { await testPushNotification(); setTestDone(true); }
    catch { setError(true); }
    finally { setBusy(false); }
  }
  return <View style={{ gap: 8 }}>
    <Notice>{t(
      'Optional für dieses iPhone: Bereits verschlüsselte Nachrichten auch bei gesperrtem Gerät empfangen. Gilt für alle freigegebenen Online-Kontakte. Apple erhält Push-Metadaten. Keine Entschlüsselung, PIN-Abfrage oder Lesebestätigung im Hintergrund. iOS kann die Ausführung verzögern oder verhindern, besonders nach erzwungenem Beenden.',
      'Optional for this iPhone: receive already encrypted messages while locked, for all approved online contacts. Apple receives push metadata. No background decryption, PIN prompt or read receipt. iOS may delay or prevent execution, especially after force-quit.',
    )}</Notice>
    <Notice>{status.enabled
      ? stale
        ? t('Aktiviert, aber nicht registriert: Update erforderlich.', 'Enabled but not registered: update required.')
      : status.registered
        ? t('Hintergrundempfang registriert – Zustellung nicht garantiert.', 'Background receive registered – delivery is not guaranteed.')
        : t('Aktiviert, Registrierung noch nicht bestätigt. Im Vordergrund erneut prüfen.', 'Enabled, registration not yet confirmed. Check again in the foreground.')
      : status.revocationPending
        ? t('Lokal deaktiviert. Server-Widerruf wartet auf Verbindung.', 'Disabled locally. Server revocation awaits connectivity.')
        : t('Hintergrundempfang deaktiviert.', 'Background receive disabled.')}</Notice>
    {status.enabled && stale && <Notice error>{t('Update erforderlich: Dieser Build unterstützt Mitteilungen nicht. Nicht registriert.', 'Update required: this build lacks notification support. Not registered.')}</Notice>}
    {pDenied && <Notice error>{t('Mitteilungen sind nicht erlaubt. Erlaube sie in den iPhone-Einstellungen.', 'Notifications are not allowed. Allow them in iPhone settings.')}</Notice>}
    {status.enabled && !stale && <View style={{ gap: 4 }} testID="background-stages">
      <Notice error={stage(status.apnsRegistered) === 'err'}>{t('Apple-APNs-Token: ', 'Apple APNs token: ') + label(stage(status.apnsRegistered))}</Notice>
      <Notice error={stage(status.serverRegistered) === 'err'}>{t('Server-Abonnement: ', 'Server subscription: ') + label(stage(status.serverRegistered))}</Notice>
    </View>}
    {!stale && status.canRegister === false && <Notice>{t('Verifiziere einen Kontakt per QR. Die Push-Einrichtung erfolgt danach automatisch.', 'Verify a contact by QR. Push setup then completes automatically.')}</Notice>}
    {remote === 'ok' && <Notice>{t('Apple hat den Test akzeptiert. Prüfe, ob die Mitteilung auf diesem iPhone erscheint; das ist kein Nachrichtenempfang und keine Entschlüsselung.', 'Apple accepted the test. Confirm the notification appears on this iPhone; this is not message receipt/decryption.')}</Notice>}
    {remote === 'rejected' && <Notice error>{t('Apple hat den Test abgelehnt. Kein Erfolg. Registrierung prüfen und erneut versuchen.', 'Apple rejected the test. Not a success. Check registration and try again.')}</Notice>}
    {remote === 'fail' && <Notice error>{t('Test fehlgeschlagen. Erneut versuchen; der Server erlaubt nur einen Test pro Minute (60 Sekunden warten).', 'Test failed. Try again; the server allows one test per minute (wait 60 seconds).')}</Notice>}
    {testDone && <Notice>{t('Lokale Testmitteilung wird in 3 Sekunden angezeigt (auch als Banner im Vordergrund). Das ist weder Server-/APNs-Zustellung noch Empfang oder Entschlüsselung.', 'Local test notification will appear in 3 seconds (foreground banner allowed). This is not server/APNs delivery, receipt or decryption.')}</Notice>}
    {!status.available && <Notice error>{t('Dieser signierte Build hat keine passende APNs-Konfiguration.', 'This signed build has no matching APNs configuration.')}</Notice>}
    {(error || loadError) && <Notice error>{t('Einstellung konnte nicht bestätigt werden. Erneut prüfen.', 'Setting could not be confirmed. Check again.')}</Notice>}
    {!managed && <Action testID="background-transport-toggle" secondary busy={busy}
      disabled={disabled || (!status.enabled && (!status.available || !ready || stale || status.canRegister === false))}
      label={status.enabled ? t('Hintergrundempfang deaktivieren', 'Disable background receive') : t('Hintergrundempfang aktivieren', 'Enable background receive')}
      onPress={() => void toggle()} />}
    {status.enabled && !stale && <Action testID="background-transport-check" secondary busy={busy} disabled={disabled}
      label={t('Registrierung prüfen', 'Check registration')} onPress={() => void check()} />}
    {granted(perm) && !stale && <Action testID="background-transport-test" secondary disabled={busy || disabled}
      label={t('Lokale Testmitteilung (kein Server-/APNs-Test)', 'Local test notification (not a server/APNs test)')} onPress={() => void test()} />}
    {status.enabled && status.registered && granted(perm) && !stale && <Action testID="background-transport-test-remote" secondary busy={busy} disabled={disabled}
      label={t('Push über Apple testen', 'Test Push via Apple')} onPress={() => void testRemote()} />}
    <Action testID="background-transport-settings" secondary disabled={busy}
      label={t('iPhone-App-Einstellungen öffnen', 'Open iPhone app settings')}
      onPress={() => { void openBackgroundSettings().catch(() => setError(true)); }} />
  </View>;
}
