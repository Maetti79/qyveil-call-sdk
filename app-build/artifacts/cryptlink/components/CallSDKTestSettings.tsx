import React, { useRef, useState } from 'react';
import { Action, AppText, Card, Notice } from '@/components/ui';
import { useLanguage } from '@/providers/LanguageProvider';
import { useColors } from '@/hooks/useColors';
import { callSDKTestAvailability, runCallSDKTest, type CallSDKTestResult } from '@/lib/call-sdk-test';

export function CallSDKTestSettings() {
  const { language } = useLanguage();
  const c = useColors();
  const t = (de: string, en: string) => language === 'en' ? en : de;
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [result, setResult] = useState<CallSDKTestResult | null>(null);
  const [error, setError] = useState(false);
  const availability = callSDKTestAvailability();

  async function run() {
    if (running.current) return;
    running.current = true;
    setBusy(true); setResult(null); setError(false);
    try { setResult(await runCallSDKTest()); }
    catch { setError(true); }
    finally { running.current = false; setBusy(false); }
  }

  const unavailable = {
    unsupported: t('Nur im nativen iOS-Build verfügbar. Im Browser wird kein SDK-Test ausgeführt.',
      'Available only in a native iOS build. No SDK test runs in the browser.'),
    missing: t('Das Testmodul fehlt in dieser App. Installiere den neuen iOS-Testbuild.',
      'This app has no test module. Install the new iOS test build.'),
    outdated: t('Dieser Build enthält nur den bisherigen Integrationstest. Für die erweiterten Verschlüsselungs- und Manipulationstests ist ein neuer iOS-Build erforderlich.',
      'This build contains only the previous integration test. The extended encryption and tamper tests require a new iOS build.'),
    excluded: t('Das Anruf-SDK ist in diesem Build nicht eingebunden. Ein neuer Build mit aktiviertem SDK-Integrationstest ist erforderlich.',
      'The call SDK is not included in this build. A new build with the SDK integration test enabled is required.'),
    failed: t('Der SDK-Status konnte nicht bestätigt werden. Der Test bleibt gesperrt.',
      'The SDK status could not be verified. The test remains disabled.'),
  };
  const check = (ok: boolean, de: string, en: string) =>
    `${ok ? t('OK', 'PASS') : t('FEHLER', 'FAIL')} · ${t(de, en)}`;

  return <Card>
    <AppText literal variant="small" style={{ color: c.primary }}>{t('EXPERIMENTELL', 'EXPERIMENTAL')}</AppText>
    <AppText literal variant="label">{t('Anruf-SDK · Integrationstest', 'Call SDK · integration test')}</AppText>
    <AppText literal>{t('Prüft das native SDK, getrennte SDK-Klassen und AES-256-Paketverschlüsselung mit Manipulations- und Schlüsseltests. Verwendet nur künstliche Testdaten. Kein Zugriff auf Nachrichten, Kamera oder Mikrofon.',
      'Checks the native SDK, separate SDK classes and AES-256 packet encryption with tamper and key tests. Uses synthetic test data only. No access to messages, camera or microphone.')}</AppText>
    {availability !== 'available' && <Notice error={availability === 'failed'}>{unavailable[availability]}</Notice>}
    <Action testID="call-sdk-test" label={t('SDK-Test starten', 'Run SDK test')}
      onPress={() => void run()} busy={busy} disabled={busy || availability !== 'available'} />
    {error && <Notice error>{t('SDK-Test konnte nicht ausgeführt werden. Bitte erneut versuchen. Es wurde kein Anruf gestartet.',
      'The SDK test could not run. Please try again. No call was started.')}</Notice>}
    {result && <>
      <Notice error={!result.passed}>{result.passed
        ? t('SDK-Integrationstest bestanden.', 'SDK integration test passed.')
        : t('SDK-Integrationstest nicht bestanden.', 'SDK integration test failed.')}</Notice>
      <AppText literal variant="small">{[
        check(result.sdkIncluded, 'Natives SDK eingebunden', 'Native SDK included'),
        check(result.keyProvider, 'Schlüssel-Selbsttest', 'Key-provider self-test'),
        check(result.distinctClasses, 'Getrennte SDK-Klassen', 'Separate SDK classes'),
        check(result.requested256Bits, '256-Bit-Konfiguration angefordert', '256-bit configuration requested'),
        check(result.packetRoundTrip, 'Paket ver- und entschlüsselt', 'Packet encrypted and decrypted'),
        check(result.packetTamper, 'Manipulationen abgewiesen', 'Tampering rejected'),
        check(result.packetWrongKeys, 'Falsche und fehlende Schlüssel abgewiesen', 'Wrong and missing keys rejected'),
        check(result.independentlyVerified256Bits, 'AES-256-Paket unabhängig geprüft', 'AES-256 packet independently verified'),
      ].join('\n')}</AppText>
    </>}
    <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t(
      'Ein bestandener Test bestätigt noch keine Medienverschlüsselung und keine Post-Quanten-Sicherheit vollständiger Anrufe. Experimentelle Anrufe benötigen zusätzlich das korrigierte, mediengeprüfte SDK. Audio-/Videoanrufe bleiben deaktiviert, solange diese Freigabe fehlt. Zwei-iPhone-Tests stehen aus.',
      'A passing test does not yet verify media encryption or post-quantum security of complete calls. Experimental calls additionally require the hardened, media-tested SDK. Audio/video calls remain disabled without that qualification. Two-iPhone tests are still outstanding.')}</AppText>
  </Card>;
}
