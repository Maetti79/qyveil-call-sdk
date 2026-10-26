import React, { useEffect, useRef, useState } from 'react';
import { AppState, Modal, Platform, ScrollView, Share, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { Chip, OpStatus, QrOnly, type Op, type Tr } from '@/components/pairing/kit';
import { AudioTransfer } from '@/components/AudioTransfer';
import { NearbyTransfer } from '@/components/NearbyTransfer';
import { AppText, layout } from '@/components/ui';
import { useColors } from '@/hooks/useColors';
import { labLink, labRequest } from '@/lib/ratchet-lab';
import type { TransferPreferences } from '@/lib/transfer-preferences';
import { imageTransferPacket } from '@/lib/image-attachments/store';
import { isImagePacket } from '@/lib/image-attachments/packet';

/** Export the existing ciphertext on demand; never Read or encrypt a second message. */
export function MessageTransferActions({ contactId, messageId, production, methods, disabled, t, children, menu = false, started = false, onNearbyAcknowledged, onShared, image = false }: {
  contactId: string; messageId: string; production: boolean; methods: Readonly<TransferPreferences>;
  disabled: boolean; t: Tr; children?: React.ReactNode | ((onStart: () => void) => React.ReactNode); menu?: boolean; started?: boolean;
  onNearbyAcknowledged?: () => void;
  onShared?: () => void;
  image?: boolean;
}) {
  const c = useColors();
  const [overlay, setOverlay] = useState<{ kind: 'qr' | 'audio' | 'local'; link: string }>();
  const [op, setOp] = useState<Op>();
  const [loading, setLoading] = useState(false);
  const [actionStarted, setActionStarted] = useState(false);
  const onStart = () => setActionStarted(true);
  const epoch = useRef(0);
  const close = React.useCallback(() => { epoch.current++; setOverlay(undefined); setLoading(false); }, []);
  useFocusEffect(React.useCallback(() => close, [close]));
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => { if (state !== 'active') close(); });
    return () => { epoch.current++; sub.remove(); };
  }, [close]);
  useEffect(() => {
    if (overlay && !methods[overlay.kind === 'qr' ? 'qr' : overlay.kind]) close();
  }, [methods.qr, methods.audio, methods.local, overlay, close]);
  useEffect(() => { if (disabled) close(); }, [disabled, close]);
  async function transfer(kind: 'share' | 'copy' | 'qr' | 'audio' | 'local') {
    if (loading || disabled) return;
    if (image && kind !== 'local') return;
    onStart();
    const mine = ++epoch.current;
    setLoading(true); setOp(undefined);
    try {
      const result = await labRequest<{ packet: string }>({ operation: 'Resend', id: contactId, message: messageId }, production);
      if (mine !== epoch.current) return;
      const packet = await imageTransferPacket(contactId, messageId, result.packet);
      if (mine !== epoch.current) return;
      if (isImagePacket(packet) && kind !== 'local') throw new Error('Image transport not permitted');
      const link = isImagePacket(packet) ? packet : labLink(packet, production);
      if (kind === 'share') {
        const result = await Share.share({ message: link });
        if (mine === epoch.current && result.action === Share.sharedAction) onShared?.();
      }
      else if (kind === 'copy') {
        await Clipboard.setStringAsync(link);
        if (mine === epoch.current) { setOp({ state: 'ok', text: t('Kopiert.', 'Copied.') }); onShared?.(); }
      } else {
        setOverlay({ kind, link });
        if (kind === 'qr') onShared?.();
      }
    } catch {
      if (mine === epoch.current) setOp({ state: 'error', text: t('Übertragung nicht gestartet. Nachricht unverändert; erneut versuchen.', 'Transfer not started. Message unchanged; try again.') });
    } finally { if (mine === epoch.current) setLoading(false); }
  }
  const id = `transfer-${messageId.slice(0, 6)}`;
  return <View style={{ gap: 8 }}>
    <ScrollView horizontal={!menu} scrollEnabled={!menu} testID={`${id}-actions`} showsHorizontalScrollIndicator={false}
      style={!menu && (actionStarted || started) ? { display: 'none' } : undefined}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ flexGrow: 1, flexDirection: menu ? 'column' : 'row', alignItems: menu ? 'stretch' : 'center', justifyContent: 'flex-end', gap: 8 }}>
      {typeof children === 'function' ? children(onStart) : children}
      {!image && <Chip testID={`${id}-share`} icon="share" label={t('Teilen', 'Share')} disabled={disabled || loading} onPress={() => void transfer('share')} />}
      {!image && Platform.OS === 'web' && <Chip testID={`${id}-copy`} icon="copy" label={t('Kopieren', 'Copy')} disabled={disabled || loading} onPress={() => void transfer('copy')} />}
      {!image && methods.qr && <Chip testID={`${id}-qr`} icon="grid" label={t('QR zeigen', 'Show QR')} disabled={disabled || loading} onPress={() => void transfer('qr')} />}
      {!image && methods.audio && <Chip testID={`${id}-audio`} icon="volume-2" label="Audio" disabled={disabled || loading} onPress={() => void transfer('audio')} />}
      {methods.local && <Chip testID={`${id}-local`} icon="smartphone" label="Phone-to-Phone" disabled={disabled || loading} onPress={() => void transfer('local')} />}
    </ScrollView>
    <OpStatus op={op} />
    {!!overlay && <Modal transparent animationType="fade" visible onRequestClose={close}>
      <View style={{ flex: 1, justifyContent: 'center', backgroundColor: c.background + 'EE', padding: 20 }}>
        <View accessibilityViewIsModal style={{ maxHeight: '90%', width: '100%', maxWidth: 560, alignSelf: 'center', padding: 20, gap: 16, borderRadius: 20, borderWidth: 1, borderColor: c.border, backgroundColor: c.card }}>
          <View style={[layout.row, { justifyContent: 'space-between' }]}>
            <AppText literal variant="label">{overlay.kind === 'qr' ? t('QR-Übertragung', 'QR transfer') : overlay.kind === 'audio' ? t('Audioübertragung', 'Audio transfer') : 'Phone-to-Phone'}</AppText>
            <Chip testID={`${id}-close`} icon="x" label={t('Schließen', 'Close')} onPress={close} />
          </View>
          <ScrollView>
            {overlay.kind === 'qr' && <QrOnly value={overlay.link} t={t} testID={`${id}-frames`} message />}
            {overlay.kind === 'audio' && <AudioTransfer link={overlay.link} t={t} testID={`${id}-audio-player`} onSent={close} onPlaying={onShared} />}
            {overlay.kind === 'local' && <NearbyTransfer link={overlay.link} t={t} testID={`${id}-nearby`} onSent={() => { onNearbyAcknowledged?.(); close(); }} />}
          </ScrollView>
        </View>
      </View>
    </Modal>}
  </View>;
}
