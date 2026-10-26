import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, PixelRatio, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { getRandomBytes } from 'expo-crypto';
import { bytesToHex } from '@noble/hashes/utils.js';
import { useFocusEffect } from 'expo-router';
import QRCode from 'react-native-qrcode-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { FIXTURES, LabSession, LIMITS } from '@/crypto/mls-qualification/transport/qr-runtime';

type Lang = 'de' | 'en';
type Result = { id: string; kind: string; size: number; digest: string };

const secs = (ms: number) => `${Math.ceil(Math.max(0, ms) / 1000)} s`;

function Btn({ icon, label, onPress, disabled, danger, id }: {
  icon: React.ComponentProps<typeof Feather>['name']; label: string; onPress: () => void;
  disabled?: boolean; danger?: boolean; id: string;
}) {
  const c = useColors();
  return <Pressable testID={id} accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [s.btn, { borderColor: danger ? c.destructive : c.border, backgroundColor: c.secondary, opacity: disabled ? .4 : pressed ? .7 : 1 }]}>
    <Feather name={icon} size={15} color={danger ? c.destructive : c.primary} />
    <Text style={{ color: danger ? c.destructive : c.foreground, fontWeight: '600', fontSize: 13, flexShrink: 1 }}>{label}</Text>
  </Pressable>;
}
function Card({ title, children }: { title: string; children: React.ReactNode }) {
  const c = useColors();
  return <View style={[s.card, { backgroundColor: c.card, borderColor: c.border }]}>
    <Text accessibilityRole="header" style={{ color: c.foreground, fontSize: 17, fontWeight: '700' }}>{title}</Text>
    {children}
  </View>;
}

export function MultipartQrLab() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [lang, setLang] = useState<Lang>('de');
  const t = (de: string, en: string) => (lang === 'de' ? de : en);
  const sessionRef = useRef<LabSession | null>(null);
  if (!sessionRef.current) sessionRef.current = new LabSession();
  const session = sessionRef.current;
  const [, setTick] = useState(0);
  const bump = useCallback(() => setTick(n => n + 1), []);
  const [fixture, setFixture] = useState<string>(FIXTURES[0]?.name ?? '');
  const [idx, setIdx] = useState(0);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<Result>();
  const [lastState, setLastState] = useState<string>();
  const [layoutSize, setLayoutSize] = useState<number>();
  const [permission, requestPermission] = useCameraPermissions();
  const appActive = useRef(AppState.currentState === 'active');
  const generation = useRef(0);
  const visible = () => Platform.OS !== 'web' || typeof document === 'undefined' || document.visibilityState === 'visible';

  const abort = useCallback(() => {
    generation.current++;
    session.reset();
    setScanning(false); setError(undefined); setResult(undefined); setLastState(undefined); setIdx(0);
    bump();
  }, [session, bump]);
  const abortRef = useRef(abort);
  abortRef.current = abort;

  useEffect(() => {
    const lose = () => { appActive.current = false; session.foregroundLost(); abortRef.current(); };
    const sub = AppState.addEventListener('change', st => {
      if (st !== 'active') lose(); else appActive.current = true;
    });
    const w = Platform.OS === 'web' && typeof window !== 'undefined' ? window : undefined;
    const onVis = () => { if (document.visibilityState !== 'visible') lose(); else appActive.current = true; };
    const focus = () => { appActive.current = true; };
    w?.addEventListener('blur', lose); w?.addEventListener('pagehide', lose);
    w?.addEventListener('focus', focus);
    if (w) document.addEventListener('visibilitychange', onVis);
    return () => {
      sub.remove();
      w?.removeEventListener('blur', lose); w?.removeEventListener('pagehide', lose);
      w?.removeEventListener('focus', focus);
      if (w) document.removeEventListener('visibilitychange', onVis);
      generation.current++; session.reset();
    };
  }, [session]);

  useFocusEffect(useCallback(() => () => { abortRef.current(); }, []));

  // One sweep per second; expiry itself is enforced synchronously by the runtime.
  useEffect(() => {
    const h = setInterval(() => { if (session.sender) session.senderRemainingMs(); bump(); }, 1000);
    return () => clearInterval(h);
  }, [session, bump]);

  const startSender = () => {
    abort();
    if (!appActive.current || !visible()) return;
    try {
      session.startSender(fixture, bytesToHex(getRandomBytes(16)));
      setIdx(0); bump();
    } catch { setError(t('Übertragung konnte nicht erzeugt werden.', 'Could not create transfer.')); }
  };
  const startScan = async () => {
    abort();
    const ticket = generation.current;
    try {
      const p = permission?.granted ? permission : await requestPermission();
      // Permission dialogs, cancellation or navigation may have revoked this request.
      if (ticket !== generation.current || !appActive.current || !visible()) return;
      if (!p.granted) { setError(p.canAskAgain === false
        ? t('Kamera verweigert. In den Systemeinstellungen erlauben.', 'Camera denied. Allow it in system settings.')
        : t('Kamerazugriff nötig. Erneut tippen und erlauben.', 'Camera access required. Tap again and allow.')); return; }
      session.openScanner(); setScanning(true); bump();
    } catch {
      if (ticket === generation.current && appActive.current && visible())
        setError(t('Kamera nicht verfügbar.', 'Camera unavailable.'));
    }
  };
  const stopScan = abort;
  const onScan = (data: string) => {
    if (!session.active || !appActive.current || !visible()) return;
    try {
      const r = session.accept(data);
      setError(undefined);
      if (r.state === 'complete') { setResult({ id: r.id, kind: r.kind, size: r.size, digest: r.digest }); setLastState('complete'); }
      else setLastState(r.state);
    } catch (e) { setError(e instanceof Error ? e.message : t('Frame abgelehnt.', 'Frame rejected.')); }
    bump();
  };

  const sender = session.sender;
  const senderMs = sender ? session.senderRemainingMs() : 0;
  const live = session.sender;
  const statuses = session.receiver.status();
  const total = live?.frames.length ?? 0;
  const safeIdx = Math.min(idx, Math.max(0, total - 1));

  const muted = { color: c.mutedForeground, fontSize: 13, lineHeight: 19 } as const;
  const mono = { color: c.foreground, fontSize: 12, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' } as const;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.background }} keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 16, gap: 14, paddingTop: insets.top + (Platform.OS === 'web' ? 67 : 12), paddingBottom: insets.bottom + (Platform.OS === 'web' ? 34 : 24) }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ flex: 1, color: c.primary, fontSize: 11, letterSpacing: 1.2 }}>{t('TECHNISCHES LABOR', 'TECHNICAL LAB')}</Text>
        <Btn id="qr-lab-lang" icon="globe" label={lang === 'de' ? 'EN' : 'DE'} onPress={() => setLang(l => (l === 'de' ? 'en' : 'de'))} />
      </View>
      <Text accessibilityRole="header" style={{ color: c.foreground, fontSize: 24, fontWeight: '700', lineHeight: 30 }}>
        {t('Mehrteilige QR-Qualifikation', 'Multipart QR qualification')}
      </Text>
      <View style={[s.notice, { backgroundColor: c.dangerSurface }]}>
        <Feather name="alert-triangle" size={15} color={c.destructive} style={{ marginTop: 2 }} />
        <Text style={{ flex: 1, color: c.destructive, fontSize: 13, lineHeight: 19 }}>
          {t('Nur synthetische Testdaten. Keine Kontakte, Tresore oder Schlüssel. Noch keine iPhone-Qualifikation. Keine Verbindung, keine Entschlüsselung.',
            'Synthetic test data only. No contacts, vaults or keys. No iPhone qualification yet. Nothing is connected or decrypted.')}
        </Text>
      </View>
      <Btn id="qr-lab-abort" icon="lock" danger label={t('Labor sperren und alles verwerfen', 'Lock lab and discard everything')} onPress={abort} />

      <Card title={t('Sender', 'Sender')}>
        <View style={{ gap: 8 }}>
          {FIXTURES.map(f => {
            const on = f.name === fixture;
            return (
              <Pressable key={f.name} testID={`qr-lab-fixture-${f.name}`} accessibilityRole="radio" accessibilityState={{ selected: on }}
                onPress={() => setFixture(f.name)}
                style={[s.fix, { borderColor: on ? c.primary : c.border, backgroundColor: on ? c.secondary : 'transparent' }]}>
                <Feather name={on ? 'check-circle' : 'circle'} size={16} color={on ? c.primary : c.mutedForeground} />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: c.foreground, fontSize: 14, fontWeight: '600' }}>{f.label}</Text>
                  <Text style={muted}>{`${f.kind} · ${f.size} B`}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
        <Btn id="qr-lab-send" icon="play" label={t('Neue Übertragung erzeugen', 'Create new transfer')} onPress={startSender} disabled={!fixture} />
        {live ? (
          <View style={{ gap: 10 }}>
            <Text style={muted}>{t(`Läuft ab in ${secs(senderMs)} (fest ${secs(LIMITS.lifetimeMs)}). Teil ${safeIdx + 1} von ${total}. ID ${live.id}`,
              `Expires in ${secs(senderMs)} (fixed ${secs(LIMITS.lifetimeMs)}). Part ${safeIdx + 1} of ${total}. ID ${live.id}`)}</Text>
            <View testID="qr-lab-qr" onLayout={e => setLayoutSize(e.nativeEvent.layout.width)}
              style={[s.qr, { backgroundColor: c.qrBackground }]} accessible accessibilityLabel={t('Synthetischer QR-Teil', 'Synthetic QR part')}>
              <QRCode value={live.frames[safeIdx]} size={232} quietZone={8} ecl="M" color={c.qrForeground} backgroundColor={c.qrBackground} />
            </View>
            <View style={s.row}>
              <Btn id="qr-lab-prev" icon="chevron-left" label={t('Zurück', 'Previous')} disabled={safeIdx === 0} onPress={() => setIdx(safeIdx - 1)} />
              <Btn id="qr-lab-next" icon="chevron-right" label={t('Weiter', 'Next')} disabled={safeIdx >= total - 1} onPress={() => setIdx(safeIdx + 1)} />
            </View>
            <View style={s.row}>
              {live.frames.map((_, i) => (
                <Pressable key={i} testID={`qr-lab-part-${i + 1}`} accessibilityRole="button"
                  accessibilityLabel={t(`Teil ${i + 1} wählen`, `Select part ${i + 1}`)} accessibilityState={{ selected: i === safeIdx }}
                  onPress={() => setIdx(i)}
                  style={[s.part, { borderColor: i === safeIdx ? c.primary : c.border, backgroundColor: i === safeIdx ? c.primary : c.secondary }]}>
                  <Text style={{ color: i === safeIdx ? c.primaryForeground : c.foreground, fontWeight: '600', fontSize: 13 }}>{i + 1}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={mono}>{`QR 232 px logical, ECL M, quiet 8\nlayout: ${layoutSize ?? '?'} px, PixelRatio ${PixelRatio.get()}\nlighting: NOT MEASURED`}</Text>
            <Text style={mono}>{`size ${live.size} B\ndigest ${live.digest}`}</Text>
          </View>
        ) : sender === null && session.active === false ? (
          <Text style={muted}>{t('Kein aktiver Sender. Übertragungen laufen nach 120 s ab.', 'No active sender. Transfers expire after 120 s.')}</Text>
        ) : null}
      </Card>

      <Card title={t('Empfänger', 'Receiver')}>
        {!scanning ? (
          <Btn id="qr-lab-scan" icon="camera" label={t('Kamera starten', 'Start camera')} onPress={() => void startScan()} />
        ) : (
          <View style={{ gap: 10 }}>
            <View style={[s.camera, { borderColor: c.primary }]}>
              <CameraView testID="qr-lab-camera" style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onMountError={() => { abort(); setError(t('Kamera konnte nicht starten.', 'Camera could not start.')); }}
                onBarcodeScanned={({ data }) => onScan(data)} />
            </View>
            <Btn id="qr-lab-stop" icon="x" label={t('Kamera stoppen und verwerfen', 'Stop camera and discard')} onPress={stopScan} />
            <Text style={muted}>{t('Nach Hintergrund oder Fokusverlust bleibt der Scanner leer und aus.', 'After background or focus loss the scanner stays empty and off.')}</Text>
          </View>
        )}
        {!!error && (
          <View testID="qr-lab-error" accessibilityLiveRegion="polite" style={[s.notice, { backgroundColor: c.dangerSurface }]}>
            <Feather name="alert-circle" size={15} color={c.destructive} style={{ marginTop: 2 }} />
            <Text style={{ flex: 1, color: c.destructive, fontSize: 13, lineHeight: 19 }}>{error}</Text>
          </View>
        )}
        {lastState === 'duplicate' && <Text style={muted}>{t('Wiederholung erkannt, ignoriert.', 'Repeat recognized, ignored.')}</Text>}
        {statuses.map(st => {
          const pct = st.total ? st.received / st.total : 0;
          return (
            <View key={st.id} testID={`qr-lab-status-${st.id}`} style={[s.fix, { borderColor: c.border, flexDirection: 'column', alignItems: 'stretch', gap: 6 }]}>
              <Text style={mono}>{`${st.kind} · ID ${st.id}`}</Text>
              <View style={{ height: 4, borderRadius: 2, backgroundColor: c.border }}>
                <View style={{ height: 4, borderRadius: 2, width: `${Math.round(pct * 100)}%`, backgroundColor: c.primary }} />
              </View>
              <Text style={muted}>{t(`${st.received} von ${st.total} Teilen. Fehlend: ${st.missing.length ? st.missing.join(', ') : 'keine'}. Frist: ${secs(st.remainingMs)}`,
                `${st.received} of ${st.total} parts. Missing: ${st.missing.length ? st.missing.join(', ') : 'none'}. Deadline: ${secs(st.remainingMs)}`)}</Text>
              <Btn id={`qr-lab-cancel-${st.id}`} icon="trash-2" danger label={t('Diese Übertragung verwerfen', 'Discard this transfer')}
                onPress={() => { session.receiver.cancel(st.id); bump(); }} />
            </View>
          );
        })}
        {!statuses.length && !result && <Text style={muted}>{t('Noch keine Teile empfangen.', 'No parts received yet.')}</Text>}
        {result && (
          <View testID="qr-lab-complete" style={[s.fix, { borderColor: c.primary, flexDirection: 'column', alignItems: 'stretch', gap: 4 }]}>
            <Text style={{ color: c.primary, fontWeight: '700', fontSize: 14 }}>{t('Vollständig empfangen', 'Completely received')}</Text>
            <Text style={mono}>{`${result.kind} · ID ${result.id}\nsize ${result.size} B\ndigest ${result.digest}`}</Text>
            <Text style={muted}>{t('Nur Größe und Prüfsumme. Nicht verbunden, nicht entschlüsselt.', 'Size and digest only. Not connected, not decrypted.')}</Text>
          </View>
        )}
      </Card>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 12 },
  btn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 999, borderWidth: 1, alignSelf: 'flex-start' },
  notice: { flexDirection: 'row', gap: 8, padding: 10, borderRadius: 10, alignItems: 'flex-start' },
  fix: { flexDirection: 'row', gap: 10, alignItems: 'center', borderWidth: 1, borderRadius: 12, padding: 10 },
  qr: { alignSelf: 'center', padding: 8, borderRadius: 14 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  part: { minWidth: 40, minHeight: 40, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  camera: { height: 280, borderRadius: 16, overflow: 'hidden', borderWidth: 1 },
});
