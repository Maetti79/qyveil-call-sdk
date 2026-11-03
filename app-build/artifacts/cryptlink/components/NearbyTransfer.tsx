import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import { ThemedLogo } from '@/components/ThemedLogo';
import { useFocusEffect } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { AppText, Action, Card, type Tone } from '@/components/ui';
import { useColors } from '@/hooks/useColors';
import { nearby, nearbyPairingAvailable, type NearbyEvent } from '@/lib/nearby';
import { usePairingAwake } from '@/hooks/usePairingAwake';

type Props = {
  pairing?: boolean;
  link?: string; buttonLabel?: string; onReceive?: (packet: string) => void; onSent?: () => void; disabled?: boolean; tone?: Tone;
  t: (de: string, en: string) => string; testID: string;
};
/** Transport only. The caller retains the normal authenticated import/Read flow. */
export function NearbyTransfer({ link, buttonLabel, onReceive, onSent, disabled, t, testID, pairing = false, tone }: Props) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const [peers, setPeers] = useState<NonNullable<NearbyEvent['peers']>>([]);
  const [error, setError] = useState(false);
  const [sent, setSent] = useState(false);
  const [received, setReceived] = useState(false);
  const [sending, setSending] = useState(false);
  const [name, setName] = useState('');
  const live = useRef(false);
  const busy = useRef(false);
  const delivered = useRef(false);
  const epoch = useRef(0);
  usePairingAwake(open && !!nearby);
  const close = useCallback(() => { live.current = false; epoch.current++; busy.current = false; setOpen(false); void nearby?.stop().catch(() => {}); }, []);
  useFocusEffect(useCallback(() => close, [close]));
  useEffect(() => {
    // iOS permission dialogs are inactive, not background; do not cancel the
    // very session that requested Local Network access.
    const sub = AppState.addEventListener('change', state => { if (state === 'background') close(); });
    return () => sub.remove();
  }, [close]);
  useEffect(() => {
    // Once delivered, retain the receipt connection until Close/background.
    // Import becoming busy must not interrupt the queued transport receipt.
    if (disabled && !delivered.current) close();
  }, [disabled, close]);
  useEffect(() => {
    if (!open || !nearby || (pairing && !nearbyPairingAvailable)) return;
    const current = ++epoch.current;
    busy.current = false; delivered.current = false;
    setSending(false); setPeers([]); setSent(false); setReceived(false);
    live.current = true;
    const sub = nearby.addListener('change', event => {
      if (!live.current) return;
      if (event.kind === 'peers') setPeers(event.peers || []);
      if (event.kind === (pairing ? 'pairing' : 'packet') && event.packet && !delivered.current) {
        delivered.current = true; setReceived(true);
        onReceive?.(event.packet);
      }
      if (event.kind === 'error') { setError(true); setPeers([]); }
    });
    void (pairing ? nearby.startPairing!(!link) : nearby.start(!link)).then(alias => { if (live.current && epoch.current === current) setName(alias); })
      .catch(() => { if (live.current && epoch.current === current) setError(true); });
    return () => { live.current = false; epoch.current++; busy.current = false; sub.remove(); void nearby?.stop().catch(() => {}); };
  }, [open, link, pairing]);
  async function send(id: string) {
    if (!nearby || !link || busy.current) return;
    const current = epoch.current;
    busy.current = true; setSending(true); setError(false);
    try {
      await nearby.send(id, link);
      if (live.current && epoch.current === current) { setSent(true); onSent?.(); }
    }
    catch { if (live.current && epoch.current === current) setError(true); }
    finally { if (epoch.current === current) { busy.current = false; if (live.current) setSending(false); } }
  }
  if (Platform.OS !== 'ios' || (pairing && !nearbyPairingAvailable)) return null;
  return <>
    <Pressable testID={testID} accessibilityRole="button" disabled={disabled}
      accessibilityLabel={link ? t('iPhone zu iPhone', 'iPhone to iPhone') : t('Vom iPhone empfangen', 'Receive from iPhone')}
      onPress={() => { setPeers([]); setName(''); setSent(false); setError(false); setSending(false); setOpen(true); }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: tone === 'receive' ? c.receiveBorder : c.border,
        backgroundColor: tone === 'receive' ? c.receiveSecondary : c.secondary, borderRadius: 999, paddingHorizontal: 12, minHeight: 44, opacity: disabled ? .4 : 1 }}>
      <Feather name="radio" size={15} color={tone === 'receive' ? c.receive : c.foreground} />
      <AppText literal variant="small">{buttonLabel ?? (link ? t('iPhone zu iPhone', 'iPhone to iPhone') : t('Vom iPhone empfangen', 'Receive from iPhone'))}</AppText>
    </Pressable>
    <Modal visible={open} animationType="slide" onRequestClose={close} presentationStyle="pageSheet">
      <ScrollView contentContainerStyle={{ padding: 24, paddingTop: 42, gap: 18, flexGrow: 1, backgroundColor: c.background }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 }}>
          <ThemedLogo size={32} />
          <AppText literal variant="label" accessibilityRole="header" style={{ flex: 1, color: c.primary }}>{t('Qyveil · iPhone zu iPhone', 'Qyveil · iPhone to iPhone')}</AppText>
        </View>
        {!nearby ? <AppText literal>{t('Ein neuer iOS-Build ist für Direktübertragung erforderlich. Bis dahin Teilen oder QR verwenden.',
          'A new iOS build is required for nearby transfer. Use Share or QR until then.')}</AppText> : <>
          {!!name && <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Dieses iPhone: ', 'This iPhone: ') + name}</AppText>}
          <AppText literal>{link
            ? t('Auf dem anderen iPhone „Vom iPhone empfangen“ öffnen. Dann das Gerät unten auswählen.',
              'Open “Receive from iPhone” on the other iPhone, then select it below.')
            : received ? pairing ? t('Kopplungspaket empfangen. Schließen und den Prüf-QR direkt vom anderen iPhone scannen.',
              'Pairing packet received. Close and scan the verification QR directly from the other iPhone.')
              : t('Nachrichtenpaket empfangen. Zum Verlauf schließen; zum Entschlüsseln dort „Lesen“ antippen.',
              'Message packet received. Close to return to messages; tap “Read” there to decrypt.')
            : t('Bereit zum Empfangen. Auf dem anderen iPhone „iPhone zu iPhone“ öffnen. Beide Apps geöffnet lassen.',
              'Ready to receive. Open “iPhone to iPhone” on the other iPhone. Keep both apps open.')}</AppText>
          <Card tone={tone} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
          <Feather name="shield" size={18} color={tone === 'receive' ? c.receive : c.primary} accessible={false} />
          <AppText literal variant="small" style={{ flex: 1 }}>{pairing ? t('Gerätenamen bestätigen keine Identität. Der direkte Prüf-QR-Abgleich ist erforderlich.',
            'Device names do not verify identity. Direct verification-QR scanning is required.')
            : t('Gerätenamen sind keine Identitätsprüfung. Nur verschlüsselte Qyveil-Pakete werden übertragen.',
            'Device names do not verify identity. Only encrypted Qyveil packets are transferred.')}</AppText>
          </Card>
          {error && <AppText literal style={{ color: c.destructive }}>{t('Übertragung nicht abgeschlossen. Lokales Netzwerk und WLAN erlauben, beide Apps geöffnet lassen. Schließen und erneut öffnen.',
            'Transfer did not complete. Allow Local Network access and Wi-Fi and keep both apps open. Close and reopen to retry.')}</AppText>}
          {link && !sent && !sending && peers.map(peer => <Action key={peer.id} testID={`${testID}-peer-${peer.id}`}
            label={peer.name} secondary onPress={() => void send(peer.id)} />)}
          {link && !sent && !sending && peers.length === 0 && <AppText literal>{t('Suche nach iPhones …', 'Looking for iPhones …')}</AppText>}
          {sending && <AppText literal>{t('Übertrage …', 'Transferring …')}</AppText>}
          {sent && <AppText literal>{pairing ? t('Kopplungspaket zugestellt. Identität erst per Prüf-QR bestätigen.',
            'Pairing packet delivered. Verify identity using the verification QR.')
            : t('Das andere iPhone hat das verschlüsselte Paket erhalten. Noch keine Lesebestätigung.',
            'The other iPhone received the encrypted packet. This is not a read receipt.')}</AppText>}
        </>}
        <Action tone={tone} testID={`${testID}-cancel`} secondary label={t('Schließen', 'Close')} onPress={close} />
      </ScrollView>
    </Modal>
  </>;
}
