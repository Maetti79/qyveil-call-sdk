import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { textStyles } from '@/constants/typography';
import { useFocusEffect } from 'expo-router';
import { ActivityIndicator, AppState, Modal, Platform, Pressable, ScrollView, Share, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { Feather } from '@expo/vector-icons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Clipboard from 'expo-clipboard';
import QRCode from 'react-native-qrcode-svg';
import { pairingFrames, messageFrames, PairingCollector } from '@/lib/pairing-frames';
import { NearbyTransfer } from '@/components/NearbyTransfer';
import { AudioTransfer } from '@/components/AudioTransfer';
import { usePairingAwake } from '@/hooks/usePairingAwake';
import { useQrDetection } from '@/hooks/useQrDetection';
import { QrDetectionOverlay } from '@/components/QrDetectionOverlay';
import { inspectPacket as inspect, type Inspected } from '@/lib/ratchet-packet';
export { inspectPacket as inspect, type Inspected } from '@/lib/ratchet-packet';
import { TextInput } from '@/components/LocalizedTextInput';
import { AutoGrowInput, COMPOSER_CONTROL_HEIGHT, COMPOSER_ROW_GAP } from '@/components/AutoGrowInput';
import { AppText, layout, type Tone } from '@/components/ui';
import { useColors } from '@/hooks/useColors';
import { MAX_LAB_LINK, unpackLabInput } from '@/lib/ratchet-lab';
import { isImagePacket, parseImagePacket } from '@/lib/image-attachments/packet';
import { DEFAULT_TRANSFERS, type TransferPreferences } from '@/lib/transfer-preferences';

export type Tr = (de: string, en: string) => string;
export type Op = { state: 'busy' | 'ok' | 'error'; text: string };
/** A locally detected, user-explainable problem. Never contains key material. */
export class Hint extends Error {}

export function OpStatus({ op, testID }: { op?: Op; testID?: string }) {
  const c = useColors();
  if (!op) return null;
  const color = op.state === 'error' ? c.destructive : op.state === 'ok' ? c.primary : c.mutedForeground;
  return <Animated.View entering={FadeIn.duration(160)} testID={testID} accessibilityLiveRegion="polite"
    style={[s.status, op.state === 'error' && { backgroundColor: c.dangerSurface, paddingHorizontal: 12 }]}>
    {op.state === 'busy' ? <ActivityIndicator size="small" color={c.primary} />
      : <Feather name={op.state === 'error' ? 'alert-circle' : 'check'} size={15} color={color} style={{ marginTop: 1 }} />}
    <AppText literal variant="small" style={{ flex: 1, color }}>{op.text}</AppText>
  </Animated.View>;
}

export function Chip({ icon, label, onPress, disabled, danger, testID, tone }: {
  icon: React.ComponentProps<typeof Feather>['name']; label: string; onPress: () => void; disabled?: boolean; danger?: boolean; testID?: string; tone?: Tone;
}) {
  const c = useColors(); const rx = tone === 'receive' && !danger;
  const color = danger ? c.destructive : c.foreground;
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [s.chip, { borderColor: rx ? c.receiveBorder : c.border, backgroundColor: rx ? c.receiveSecondary : c.secondary, opacity: disabled ? .4 : pressed ? .7 : 1 }]}>
    <Feather name={icon} size={15} color={danger ? c.destructive : rx ? c.receive : c.primary} />
    <AppText literal variant="small" style={{ color, fontWeight: '600' }}>{label}</AppText>
  </Pressable>;
}

export function Details({ title, children, testID }: { title: string; children: ReactNode; testID?: string }) {
  const c = useColors(); const [open, setOpen] = useState(false);
  return <View style={[s.details, { borderColor: c.border }]}>
    <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={title}
      onPress={() => setOpen(v => !v)} style={s.detailsHead}>
      <Feather name={open ? 'chevron-down' : 'chevron-right'} size={16} color={c.mutedForeground} />
      <AppText literal variant="small" style={{ flex: 1, color: c.mutedForeground }}>{title}</AppText>
    </Pressable>
    {open && <Animated.View entering={FadeIn.duration(180)} style={{ gap: 12, paddingTop: 4 }}>{children}</Animated.View>}
  </View>;
}

export function StepHead({ kicker, title, body }: { kicker?: string; title: string; body?: string }) {
  const c = useColors();
  return <View style={{ gap: 6 }}>
    {kicker && <AppText literal variant="small" style={{ color: c.primary, letterSpacing: 1.2 }}>{kicker.toUpperCase()}</AppText>}
    <AppText literal variant="title" accessibilityRole="header">{title}</AppText>
    {body && <AppText literal variant="small" style={{ color: c.mutedForeground }}>{body}</AppText>}
  </View>;
}

export function readLink(value: string, production: boolean, t: Tr): { raw: string; info: Inspected } {
  const text = value.trim();
  if (isImagePacket(text)) {
    const image = parseImagePacket(text);
    return { raw: text, info: readLink(image.packet, production, t).info };
  }
  if (!text) throw new Hint(t('Noch nichts eingefügt. Link einfügen oder QR-Code scannen.', 'Nothing pasted yet. Paste the link or scan the QR code.'));
  if (text.length > MAX_LAB_LINK) throw new Hint(t('Zu lang für einen Qyveil-Link. Nur den einen erhaltenen Link einfügen.', 'Too long for a Qyveil link. Paste only the single link you received.'));
  if (/^https?:\/\//i.test(text)) throw new Hint(t('Das ist eine Webadresse, kein Qyveil-Link. Den Link verwenden, der mit cryptlink:// beginnt.', 'This is a web address, not a Qyveil link. Use the link that starts with cryptlink://.'));
  const lab = /^cryptlink:\/\/ratchet-lab\b/i.test(text);
  const prod = /^cryptlink:\/\/message([/?]|$)/i.test(text);
  if (production && lab) throw new Hint(t('Dieser Link stammt aus der Entwicklungsvorschau und funktioniert hier nicht.', 'This link comes from the development preview and does not work here.'));
  if (!production && prod) throw new Hint(t('Dieser Link stammt aus der iPhone-App und funktioniert nicht in der Vorschau.', 'This link comes from the iPhone app and does not work in the preview.'));
  if (/^cryptlink:\/\//i.test(text) && !lab && !prod) throw new Hint(t('Dieser Link stammt aus einer älteren Qyveil-Version und funktioniert nicht mehr.', 'This link comes from an older Qyveil version and no longer works.'));
  let raw: string;
  try { raw = unpackLabInput(text, production); }
  catch { throw new Hint(t('Kein vollständiger Qyveil-Link. Den Link erneut vollständig kopieren oder den QR-Code scannen.', 'Not a complete Qyveil link. Copy the whole link again or scan the QR code.')); }
  const info = inspect(raw);
  if (info.kind === 'broken') throw new Hint(t('Der Link ist unvollständig oder beschädigt. Erneut vollständig kopieren oder QR-Code scannen.', 'The link is incomplete or damaged. Copy it again completely or scan the QR code.'));
  const domain = (JSON.parse(raw) as { domain?: unknown } | null)?.domain;
  if (domain === (production ? 'qyveil-isolated-test-olm2' : 'qyveil-messages-mls3')) {
    throw new Hint(t('Das stammt aus der jeweils anderen App-Variante (iPhone-App oder Entwicklungsvorschau) und funktioniert hier nicht.',
      'This comes from the other app variant (iPhone app or development preview) and does not work here.'));
  }
  return { raw, info };
}

/** Display-only abbreviation; copy/share/QR/nearby always use the full link. */
export const shortLink = (v: string) => v.length > 40 ? `${v.slice(0, 22)} … ${v.slice(-10)}` : v;

export function LinkOut({ link, t, browser, testID, showCopy = true, methods = DEFAULT_TRANSFERS, dropdown = false, extraMethods }: { link: string; t: Tr; browser: boolean; testID: string; showCopy?: boolean; methods?: Readonly<TransferPreferences>; dropdown?: boolean; extraMethods?: ReactNode }) {
  const c = useColors(); const [op, setOp] = useState<Op>();
  const [menu, setMenu] = useState(false);
  const [qrLink, setQrLink] = useState<string>();
  const qrOpen = qrLink !== undefined && qrLink === link;
  const closeQr = useCallback(() => setQrLink(undefined), []);
  useFocusEffect(useCallback(() => closeQr, [closeQr]));
  useEffect(() => {
    setOp(undefined); closeQr(); setMenu(false);
    const sub = AppState.addEventListener('change', state => { if (state === 'background') { closeQr(); setMenu(false); } });
    return () => sub.remove();
  }, [link, closeQr]);
  useEffect(() => { if (!methods.qr) closeQr(); }, [methods.qr, closeQr]);
  return <View style={{ gap: 10 }}>
    <AppText literal variant="small" testID={`${testID}-preview`} style={{ color: c.mutedForeground }}>{shortLink(link)}</AppText>
    {dropdown && <Pressable testID={`${testID}-send-menu`} accessibilityRole="button" accessibilityLabel={t('Senden', 'Send')} accessibilityState={{ expanded: menu }}
      onPress={() => setMenu(v => !v)} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 14, borderRadius: 12, backgroundColor: c.primary }}>
      <Feather name="send" size={18} color={c.background} /><AppText literal style={{ color: c.background, fontWeight: '700' }}>{t('Senden', 'Send')}</AppText>
      <Feather name={menu ? 'chevron-up' : 'chevron-down'} size={18} color={c.background} />
    </Pressable>}
    {(!dropdown || menu) && <View testID={`${testID}-methods`} style={dropdown ? { gap: 10, padding: 12, borderWidth: 1, borderColor: c.border, borderRadius: 12 } : [layout.row, { flexWrap: 'wrap' }]}>
      {methods.local && <NearbyTransfer link={link} buttonLabel={t('iPhone zu iPhone · TX', 'Phone-to-Phone TX')} t={t} testID={`${testID}-nearby`} onSent={closeQr} />}
      {showCopy && <Chip testID={`${testID}-copy`} icon="copy" label={t('Kopieren', 'Copy')} onPress={() => {
        setOp({ state: 'busy', text: t('Kopiere …', 'Copying …') });
        Clipboard.setStringAsync(link).then(() => setOp({ state: 'ok', text: t('Kopiert. Jetzt beim anderen Gerät einfügen.', 'Copied. Now paste it on the other device.') }))
          .catch(() => setOp({ state: 'error', text: t('Kopieren nicht möglich. QR-Code scannen lassen oder Teilen verwenden.', 'Copy failed. Let the other device scan the QR code or use Share.') }));
      }} />}
      <Chip testID={`${testID}-share`} icon="share" label={t('Teilen', 'Share')} onPress={() => {
        setOp({ state: 'busy', text: t('Teilen wird geöffnet …', 'Opening share …') });
        Share.share({ message: link }).then(r => setOp(r.action === Share.dismissedAction ? undefined : { state: 'ok', text: t('Geteilt.', 'Shared.') }))
          .catch(() => setOp({ state: 'error', text: showCopy
            ? t('Teilen ist hier nicht verfügbar. Kopieren oder QR-Code verwenden.', 'Sharing is unavailable here. Use Copy or the QR code.')
            : t('Teilen ist hier nicht verfügbar. QR-Code oder iPhone-Direktübertragung verwenden.', 'Sharing is unavailable here. Use the QR code or Phone-to-Phone transfer.') }));
      }} />
      {methods.qr && <Chip testID={`${testID}-qr-toggle`} icon={qrOpen ? 'x' : 'grid'}
        label={qrOpen ? t('QR-Code schließen', 'Close QR code') : t('QR zeigen', 'Show QR')}
        disabled={!link} onPress={() => setQrLink(qrOpen ? undefined : link)} />}
      {methods.audio && <AudioTransfer testID={`${testID}-audio`} link={link} t={t} />}
      {methods.push && extraMethods}
    </View>}
    {qrOpen && methods.qr && <>
      {dropdown && <Chip testID={`${testID}-qr-close`} icon="x" label={t('QR-Code schließen', 'Close QR code')} onPress={closeQr} />}
      <QrOnly value={link} t={t} testID={`${testID}-qr`} message />
    </>}
    <OpStatus op={op} testID={`${testID}-status`} />
  </View>;
}

export function LinkIn({ value, onChange, t, placeholder, disabled, testID, tone, methods = DEFAULT_TRANSFERS, onSubmit, submitLabel, submitBusy }: {
  value: string; onChange: (v: string) => void; t: Tr; placeholder: string; disabled?: boolean; testID: string; tone?: Tone; methods?: Readonly<TransferPreferences>;
  /** Optional capsule mode: round Paste left, auto-growing input, round submit right. */
  onSubmit?: () => void; submitLabel?: string; submitBusy?: boolean;
}) {
  const c = useColors(); const [scanning, setScanning] = useState(false); const [op, setOp] = useState<Op>();
  const [audioOpen, setAudioOpen] = useState(false);
  const [permission, requestPermission] = useCameraPermissions(); const lock = useRef(false);
  const collector = useRef(new PairingCollector(true));
  const scanEpoch = useRef(0);
  const detection = useQrDetection(scanning && !disabled);
  usePairingAwake(scanning);
  useEffect(() => { if (!value) setOp(undefined); }, [value]);
  const cancelScan = useCallback(() => {
    scanEpoch.current++; lock.current = true; collector.current.reset(); setScanning(false);
  }, []);
  const closeReceive = useCallback(() => { cancelScan(); setAudioOpen(false); setOp(undefined); }, [cancelScan]);
  useFocusEffect(useCallback(() => closeReceive, [closeReceive]));
  useEffect(() => { if (disabled || !methods.qr) cancelScan(); }, [disabled, methods.qr, cancelScan]);
  useEffect(() => { if (disabled || !methods.audio) setAudioOpen(false); }, [disabled, methods.audio]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', st => { if (st === 'background') closeReceive(); });
    return () => sub.remove();
  }, [closeReceive]);
  async function scan() {
    const current = ++scanEpoch.current;
    setOp({ state: 'busy', text: t('Kamera wird geöffnet …', 'Opening camera …') });
    try {
      const granted = permission?.granted || (await requestPermission()).granted;
      if (current !== scanEpoch.current || AppState.currentState !== 'active') return;
      if (!granted) { setOp({ state: 'error', text: t('Kamera nicht erlaubt. In den Systemeinstellungen erlauben oder den Link einfügen.', 'Camera not allowed. Allow it in system settings or paste the link instead.') }); return; }
      lock.current = false; collector.current.reset(); setScanning(true); setOp(undefined);
    } catch { setOp({ state: 'error', text: t('Kamera nicht verfügbar. Den Link stattdessen einfügen.', 'Camera unavailable. Paste the link instead.') }); }
  }
  async function paste() {
    try {
      const v = (await Clipboard.getStringAsync()).trim();
      if (!v) setOp({ state: 'error', text: t('Zwischenablage ist leer. Zuerst den Link auf dem anderen Gerät kopieren.', 'Clipboard is empty. Copy the link on the other device first.') });
      else if (v.length > MAX_LAB_LINK) setOp({ state: 'error', text: t('Inhalt zu lang für einen Qyveil-Link.', 'Clipboard content is too long for a Qyveil link.') });
      else { onChange(v); setOp(undefined); }
    } catch { setOp({ state: 'error', text: t('Einfügen nicht erlaubt. Lange ins Feld tippen und Einfügen wählen.', 'Paste not allowed. Long-press the field and choose Paste.') }); }
  }
  const shown = isImagePacket(value) ? t('Verschlüsselter Anhang wird importiert …', 'Importing encrypted attachment …') : value;
  const accent = tone === 'receive' ? c.receive : c.primary;
  const submitOff = !!disabled || !value.trim() || isImagePacket(value);
  const round = (off: boolean, filled: boolean) => ({ pressed }: { pressed: boolean }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: 'center' as const, justifyContent: 'center' as const,
    backgroundColor: filled ? accent : 'transparent', opacity: off ? .38 : pressed ? .75 : 1, transform: [{ scale: pressed ? .94 : 1 }] });
  return <View style={{ gap: onSubmit ? COMPOSER_ROW_GAP : 10 }}>
    {onSubmit ? <View testID={`${testID}-capsule`} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2, paddingHorizontal: 4, paddingVertical: 4,
      minHeight: COMPOSER_CONTROL_HEIGHT + 8, borderRadius: 26, borderWidth: 1, borderColor: tone === 'receive' ? c.receiveBorder : c.input, backgroundColor: c.card }}>
      <Pressable testID={`${testID}-paste`} accessibilityRole="button" accessibilityLabel={t('Einfügen', 'Paste')} accessibilityState={{ disabled: !!disabled }}
        disabled={disabled} onPress={() => void paste()} style={round(!!disabled, false)}>
        <Feather name="clipboard" size={19} color={accent} />
      </Pressable>
      <AutoGrowInput testID={`${testID}-input`} accessibilityLabel={placeholder} placeholder={placeholder} placeholderTextColor={c.mutedForeground}
        value={shown} onChangeText={v => { onChange(v); setOp(undefined); }} editable={!disabled && !isImagePacket(value)} maxLength={MAX_LAB_LINK} maxLines={4}
        autoCapitalize="none" autoCorrect={false} style={{ color: c.foreground }} />
      <Pressable testID={`${testID}-submit`} accessibilityRole="button" accessibilityLabel={submitLabel ?? t('Entschlüsseln', 'Decrypt')}
        accessibilityState={{ disabled: submitOff, busy: !!submitBusy }} disabled={submitOff} onPress={onSubmit} style={round(submitOff, true)}>
        {submitBusy ? <ActivityIndicator color={c.card} /> : <Feather name="unlock" size={19} color={c.card} />}
      </Pressable>
    </View> : <TextInput testID={`${testID}-input`} accessibilityLabel={placeholder} placeholder={placeholder} placeholderTextColor={c.mutedForeground}
      value={shown} onChangeText={v => { onChange(v); setOp(undefined); }} editable={!disabled && !isImagePacket(value)} multiline maxLength={MAX_LAB_LINK}
      autoCapitalize="none" autoCorrect={false} style={[layout.input, s.small, { color: c.foreground, borderColor: tone === 'receive' ? c.receiveBorder : c.input, maxHeight: 120 }]} />}
    <View testID={`${testID}-controls`} style={[layout.row, { flexWrap: 'wrap', alignItems: 'center', minHeight: onSubmit ? COMPOSER_CONTROL_HEIGHT : undefined }]}>
      {methods.local && <NearbyTransfer tone={tone} buttonLabel={t('iPhone zu iPhone · RX', 'Phone-to-Phone RX')} t={t} disabled={disabled} testID={`${testID}-nearby`} onReceive={packet => {
        onChange(packet); setOp(undefined);
      }} />}
      {!onSubmit && <Chip testID={`${testID}-paste`} icon="clipboard" label={t('Einfügen', 'Paste')} tone={tone} disabled={disabled} onPress={() => void paste()} />}
      {methods.qr && (!scanning ? <Chip testID={`${testID}-scan`} icon="camera" label={t('QR scannen', 'Scan QR')} tone={tone} disabled={disabled} onPress={() => void scan()} />
        : <Chip testID={`${testID}-scan-cancel`} icon="x" label={t('Scan abbrechen', 'Cancel scan')} tone={tone} onPress={cancelScan} />)}
      {methods.audio && <Chip testID={`${testID}-audio-open`} icon="mic" label="Audio" tone={tone} disabled={disabled}
        onPress={() => { cancelScan(); setOp(undefined); setAudioOpen(true); }} />}
      {!!value && <Chip testID={`${testID}-clear`} icon="delete" label={t('Leeren', 'Clear')} tone={tone} disabled={disabled} onPress={() => { onChange(''); setOp(undefined); }} />}
    </View>
    {(scanning || audioOpen) && <Modal visible transparent animationType="fade" onRequestClose={closeReceive}>
      <View style={{ flex: 1, justifyContent: 'center', backgroundColor: c.background + 'EE', padding: 20 }}>
        <View accessibilityViewIsModal style={{ width: '100%', maxWidth: 560, maxHeight: '90%', alignSelf: 'center',
          borderRadius: 20, padding: 20, gap: 16, borderWidth: 1,
          borderColor: tone === 'receive' ? c.receiveBorder : c.border, backgroundColor: c.card }}>
          <View style={[layout.row, { justifyContent: 'space-between' }]}>
            <AppText literal variant="label" style={{ flex: 1, color: tone === 'receive' ? c.receive : c.foreground }}>
              {audioOpen ? t('Audio empfangen', 'Receive audio') : t('QR-Code scannen', 'Scan QR code')}
            </AppText>
            <Chip testID={`${testID}-receive-close`} icon="x" label={t('Schließen', 'Close')} tone={tone} onPress={closeReceive} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled">
    {scanning && <View style={[s.camera, { borderColor: tone === 'receive' ? c.receive : c.primary }]}>
      <CameraView onLayout={detection.onLayout} style={{ flex: 1 }} barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onMountError={() => { cancelScan(); setOp({ state: 'error', text: t('Kamera konnte nicht starten. Erneut öffnen oder den Link einfügen.', 'Camera could not start. Reopen it or paste the link.') }); }}
        onBarcodeScanned={event => {
        detection.detect(event);
        const { data } = event;
        if (lock.current || disabled) return;
        try {
          const assembled = collector.current.accept(data);
          if (assembled === null) {
            setOp({ state: 'busy', text: `${t('QR-Teile gelesen', 'QR frames scanned')}: ${collector.current.received}/${collector.current.total}` });
            return;
          }
          lock.current = true; setScanning(false); onChange(assembled);
          setOp(undefined);
        } catch {
          lock.current = true; setScanning(false);
          setOp({ state: 'error', text: t('QR-Teile passen nicht zusammen oder sind abgelaufen. Erneut scannen.', 'QR frames are mixed, damaged or expired. Scan again.') });
        }
      }} />
      <QrDetectionOverlay rect={detection.rect} label={t('QR erkannt', 'QR detected')} testID={`${testID}-detected`} />
    </View>}
    {audioOpen && <AudioTransfer testID={`${testID}-audio`} tone={tone} disabled={disabled} t={t}
      onReceive={packet => { closeReceive(); onChange(packet); }} />}
    <OpStatus op={op} testID={`${testID}-receive-status`} />
          </ScrollView>
        </View>
      </View>
    </Modal>}
    {!scanning && !audioOpen && <OpStatus op={op} testID={`${testID}-status`} />}
  </View>;
}

/** Shared animated display; message frames have a separate transport namespace. */
export function QrOnly({ value, t, testID, message = false }: { value: string; t: Tr; testID: string; message?: boolean }) {
  const c = useColors();
  const frames = useMemo(() => { try { return message ? messageFrames(value) : pairingFrames(value); } catch { return []; } }, [value, message]);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [active, setActive] = useState(true);
  const sleepPossible = usePairingAwake(active && frames.length > 0);
  useEffect(() => { setIndex(0); setPlaying(true); }, [value]);
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => setActive(state === 'active'));
    return () => listener.remove();
  }, []);
  useEffect(() => {
    if (!playing || !active || frames.length < 2) return;
    const timer = setInterval(() => setIndex(i => (i + 1) % frames.length), 650);
    return () => clearInterval(timer);
  }, [playing, active, frames.length]);
  if (!frames.length) return <AppText literal variant="small" testID={`${testID}-error`} style={{ color: c.destructive }}>
    {message ? t('Nachricht zu groß für QR. Den vollständigen Link teilen.', 'Message too large for QR. Share the complete link.')
      : t('Code kann nicht angezeigt werden. Diese Person entfernen und neu hinzufügen.', 'This code cannot be shown. Remove this person and add them again.')}</AppText>;
  if (!active) return null;
  return <View testID={testID} accessible={frames.length === 1} accessibilityLabel={t('Dein Qyveil-Code', 'Your Qyveil code')} style={[s.qr, { backgroundColor: c.card, padding: 14, borderRadius: 20 }]}>
    <View style={{ backgroundColor: c.qrBackground, padding: 8, borderRadius: 14 }}>
      <QRCode value={frames[index % frames.length]} size={232} quietZone={8} ecl="M" color={c.qrForeground} backgroundColor={c.qrBackground} />
    </View>
    {frames.length > 1 && <View style={{ gap: 8, marginTop: 12 }}>
      <AppText literal variant="small" style={{ color: c.foreground, textAlign: 'center' }}>
        {t('QR-Teil', 'QR frame')} {index + 1}/{frames.length}
      </AppText>
      <Chip testID={`${testID}-pause`} label={playing ? t('Anhalten', 'Pause') : t('Fortsetzen', 'Resume')}
        icon={playing ? 'pause' : 'play'} onPress={() => setPlaying(p => !p)} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Chip testID={`${testID}-previous`} label={t('Zurück', 'Previous')} icon="chevron-left"
          onPress={() => { setPlaying(false); setIndex(i => (i + frames.length - 1) % frames.length); }} />
        <Chip testID={`${testID}-next`} label={t('Weiter', 'Next')} icon="chevron-right"
          onPress={() => { setPlaying(false); setIndex(i => (i + 1) % frames.length); }} />
      </View>
    </View>}
    {sleepPossible && <AppText literal variant="small" style={{ color: c.mutedForeground }}>
      {t('Bildschirm wach halten nicht verfügbar. Während des Koppelns gelegentlich tippen.', 'Keeping the screen awake is unavailable. Tap occasionally while pairing.')}
    </AppText>}
  </View>;
}

/** Camera scanner. onScan is invoked ONLY from CameraView.onBarcodeScanned. */
export function PairScanner({ testID, t, label, disabled, onScan }: {
  testID: string; t: Tr; label: string; disabled?: boolean; onScan: (data: string) => Promise<string | void>;
}) {
  const c = useColors(); const [open, setOpen] = useState(false); const [op, setOp] = useState<Op>();
  const [permission, requestPermission] = useCameraPermissions(); const lock = useRef(false);
  const cameraActive = useRef(false);
  const sleepPossible = usePairingAwake(open && !disabled);
  const collector = useRef(new PairingCollector());
  const generation = useRef(0);
  const detection = useQrDetection(open && !disabled);
  useFocusEffect(useCallback(() => () => {
    generation.current++; cameraActive.current = false; collector.current.reset(); setOpen(false);
  }, []));
  useEffect(() => {
    const sub = AppState.addEventListener('change', st => {
      if (st === 'background') { generation.current++; cameraActive.current = false; collector.current.reset(); setOpen(false); }
    });
    return () => { generation.current++; cameraActive.current = false; collector.current.reset(); sub.remove(); };
  }, []);
  async function start() {
    const attempt = ++generation.current;
    setOp({ state: 'busy', text: t('Kamera wird geöffnet …', 'Opening camera …') });
    try {
      const p = permission?.granted ? permission : await requestPermission();
      if (attempt !== generation.current || AppState.currentState !== 'active') return;
      if (!p.granted) {
        setOp({ state: 'error', text: p.canAskAgain === false
          ? Platform.OS === 'web'
            ? t('Der Browser darf die Kamera nicht verwenden. In den Website-Einstellungen des Browsers die Kamera erlauben und erneut versuchen.', 'The browser is not allowed to use the camera. Allow camera access in the browser’s site settings and try again.')
            : t('Qyveil darf die Kamera nicht verwenden. In den iPhone-Einstellungen unter Qyveil die Kamera erlauben, dann erneut tippen.', 'Qyveil is not allowed to use the camera. Allow Camera for Qyveil in iPhone Settings, then tap again.')
          : t('Ohne Kamera geht es nicht. Erneut tippen und den Zugriff erlauben.', 'This needs the camera. Tap again and allow access.') });
        return;
      }
      collector.current.reset(); lock.current = false; cameraActive.current = true; setOp(undefined); setOpen(true);
    } catch { setOp({ state: 'error', text: t('Keine Kamera gefunden. Ein Gerät mit Kamera verwenden.', 'No camera found. Use a device with a camera.') }); }
  }
  return <View style={{ gap: 10 }}>
    {!open ? <Pressable testID={`${testID}-open`} accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={() => void start()}
      style={({ pressed }) => [s.scanBtn, { backgroundColor: c.primary, opacity: disabled ? .4 : pressed ? .8 : 1 }]}>
      <Feather name="camera" size={20} color={c.primaryForeground} />
      <AppText literal style={{ color: c.primaryForeground, fontWeight: '600' }}>{label}</AppText>
    </Pressable> : <View style={{ gap: 10 }}>
      <View style={[s.camera, { borderColor: c.primary, height: 300 }]}>
        <CameraView testID={`${testID}-camera`} onLayout={detection.onLayout} style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onMountError={() => { cameraActive.current = false; setOpen(false); setOp({ state: 'error', text: t('Kamera konnte nicht starten. Andere Apps mit Kamera schließen und erneut tippen.', 'The camera could not start. Close other apps using it and tap again.') }); }}
          onBarcodeScanned={event => {
            detection.detect(event);
            const { data } = event;
            if (!cameraActive.current || lock.current || disabled) return;
            let assembled: string | null;
            try { assembled = collector.current.accept(data); }
            catch {
              cameraActive.current = false; setOpen(false);
              setOp({ state: 'error', text: t('QR-Teile passen nicht zusammen oder sind abgelaufen. Erneut direkt scannen.', 'QR frames are mixed, damaged or expired. Scan directly again.') });
              return;
            }
            if (assembled === null) {
              setOp({ state: 'busy', text: `${t('QR-Teile gelesen', 'QR frames scanned')}: ${collector.current.received}/${collector.current.total}` });
              return;
            }
            lock.current = true; cameraActive.current = false; setOpen(false);
            setOp({ state: 'busy', text: t('Code erkannt …', 'Code found …') });
            const attempt = generation.current;
            onScan(assembled).then(ok => { if (attempt === generation.current) setOp(ok ? { state: 'ok', text: ok } : undefined); })
              .catch(e => { if (attempt === generation.current) setOp({ state: 'error', text: e instanceof Hint ? e.message
                : t('Das hat nicht geklappt. Die andere Person soll ihren Code erneut zeigen; dann direkt von ihrem Bildschirm scannen.', 'That did not work. Ask them to show their code again, then scan it directly from their screen.') }); });
          }} />
        <QrDetectionOverlay rect={detection.rect} label={t('QR erkannt', 'QR detected')} testID={`${testID}-detected`} />
      </View>
      <Chip testID={`${testID}-cancel`} icon="x" label={t('Abbrechen', 'Cancel')} onPress={() => { generation.current++; cameraActive.current = false; collector.current.reset(); setOpen(false); setOp(undefined); }} />
    </View>}
    <OpStatus op={op} testID={`${testID}-status`} />
    {open && sleepPossible && <AppText literal variant="small" style={{ color: c.mutedForeground }}>
      {t('Bildschirm wach halten nicht verfügbar. Während des Scannens gelegentlich tippen.', 'Keeping the screen awake is unavailable. Tap occasionally while scanning.')}
    </AppText>}
  </View>;
}

const s = StyleSheet.create({
  scanBtn: { minHeight: 56, borderRadius: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 18 },
  status: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', paddingVertical: 8, borderRadius: 10 },
  chip: { minHeight: COMPOSER_CONTROL_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 999, borderWidth: 1 },
  details: { borderTopWidth: 1, paddingTop: 10 },
  detailsHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  qr: { alignSelf: 'center', padding: 8, borderRadius: 14 },
  camera: { height: 260, borderRadius: 16, overflow: 'hidden', borderWidth: 1 },
  small: { ...textStyles.small, padding: 12, ...(Platform.OS === 'web' ? { wordBreak: 'break-all' } as object : {}) },
});
