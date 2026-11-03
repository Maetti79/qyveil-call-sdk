import React, { useEffect, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { getRandomBytes } from 'expo-crypto';
import { useColors } from '@/hooks/useColors';
import { tokens } from '@/constants/colors';
import { useLanguage } from '@/providers/LanguageProvider';
import { Action, AppText, Card, Notice } from '@/components/ui';
import { textStyles } from '@/constants/typography';
import { useChatWallet, authorizeChatOffer, cancelChatOffer } from '@/lib/wallet/chat-wallet';
import { encodeChatPayment, type ChatPayment } from '@/lib/wallet/chat-payment';
import type { AssetCode, WalletNetwork } from '@/lib/wallet/stellar';
import { Row, netLabel, short, walletError, useWipeOnBackground } from './browser-wallet-ui';

const ASSETS: AssetCode[] = ['XLM', 'USDC', 'EURC'];
const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
const TTL = 300;

/** Request: discloses own receiving address, no PIN. Offer: fresh app PIN authorises a single-use 5-min preapproval, then sends. */
export function RequestPaymentModal({ network, connection, onSend, onClose }: {
  network: WalletNetwork; connection: string; onSend: (text: string) => Promise<void>; onClose: () => void;
}) {
  const c = useColors(); const { language } = useLanguage(); const en = language === 'en';
  const web = Platform.OS === 'web';
  const wallet = useChatWallet(network);
  const own = wallet.own && wallet.own.network === network ? wallet.own : null;
  const nativePin = !web; // native: protected review/PIN sheet, no JS PIN
  const [mode, setMode] = useState<'request' | 'offer' | null>(null);
  const [asset, setAsset] = useState<AssetCode>('XLM');
  const [amount, setAmount] = useState('');
  const [pin, setPin] = useState('');
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  const busyRef = useRef(false);
  const draft = useRef<ChatPayment | null>(null); // preserved for retry (same id)
  const authorized = useRef<string | null>(null);

  const cancelAuth = () => { const id = authorized.current; authorized.current = null; if (id) { try { cancelChatOffer(connection, id); } catch { /* ignore */ } } };
  useEffect(() => { alive.current = true; return () => { alive.current = false; cancelAuth(); }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useWipeOnBackground(() => { alive.current = false; setPin(''); setReveal(false); cancelAuth(); onClose(); });

  const close = () => { alive.current = false; setPin(''); setReveal(false); cancelAuth(); onClose(); };
  const norm = amount.trim().replace(',', '.');
  const reset = () => { draft.current = null; setError(null); };

  async function create() {
    if (!own || busyRef.current || !mode || !alive.current) return;
    if (mode === 'offer' && !nativePin && !pin) return;
    busyRef.current = true; setBusy(true); setError(null);
    let p = pin; setPin(''); setReveal(false);
    try {
      const now = Math.floor(Date.now() / 1000);
      let d = draft.current;
      if (!d || d.kind !== mode || d.asset !== asset || d.amount !== norm || (mode === 'offer' && (d.expiresAt ?? 0) - 20 < now)) {
        const id = d && d.kind === mode && d.asset === asset && d.amount === norm ? d.id : hex(getRandomBytes(16));
        d = mode === 'request'
          ? { domain: 'qyveil-stellar-payment-v1', kind: 'request', id, network, destination: own.address, asset, amount: norm }
          : { domain: 'qyveil-stellar-payment-v1', kind: 'offer', id, network, destination: '', source: own.address, asset, amount: norm, expiresAt: now + TTL };
      }
      let text: string;
      try { text = encodeChatPayment(d); } catch { throw Error('INVALID_AMOUNT'); }
      draft.current = d;
      if (mode === 'offer') {
        authorized.current = d.id;
        await authorizeChatOffer(connection, d, nativePin ? '' : p, en);
        p = '';
        if (!alive.current) { cancelAuth(); return; }
      }
      await onSend(text);
      authorized.current = null; // stays valid in core until used/expired
      if (!alive.current) return;
      draft.current = null; onClose();
    } catch (e) {
      cancelAuth();
      if (!alive.current) return;
      setError(e instanceof Error && e.message === 'INVALID_AMOUNT' ? (en ? 'Invalid amount.' : 'Ungültiger Betrag.') : walletError(e, en));
    } finally { p = ''; busyRef.current = false; if (alive.current) setBusy(false); }
  }

  const tone = mode === 'offer' ? 'send' : 'receive';
  const accent = mode === 'offer' ? c.primary : c.receive;
  return <Modal visible transparent animationType="fade" onRequestClose={close}>
    <View style={{ flex: 1, justifyContent: 'center', padding: 20, backgroundColor: 'rgba(0,0,0,0.5)' }}>
    <View testID="chat-payment-modal" accessibilityViewIsModal
      style={{ backgroundColor: c.card, borderColor: c.border, borderWidth: 1, borderRadius: 16, maxHeight: '90%', overflow: 'hidden' }}>
    <ScrollView contentContainerStyle={{ padding: 18, gap: 14 }} keyboardShouldPersistTaps="handled">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        {mode && <Pressable accessibilityRole="button" accessibilityLabel={en ? 'Back' : 'Zurück'} disabled={busy} onPress={() => { setMode(null); setPin(''); reset(); }} hitSlop={10}>
          <Feather name="chevron-left" size={24} color={c.mutedForeground} /></Pressable>}
        <Feather name={mode === 'offer' ? 'arrow-up-right' : mode === 'request' ? 'arrow-down-left' : 'dollar-sign'} size={22} color={mode ? accent : c.primary} />
        <AppText literal variant="title" style={{ flex: 1 }}>{mode === 'offer' ? (en ? 'Offer payment' : 'Zahlung anbieten') : mode === 'request' ? (en ? 'Request payment' : 'Zahlung anfordern') : (en ? 'Payment' : 'Zahlung')}</AppText>
        <Pressable accessibilityRole="button" accessibilityLabel={en ? 'Close' : 'Schließen'} onPress={close} hitSlop={10}><Feather name="x" size={24} color={c.mutedForeground} /></Pressable>
      </View>
      <AppText literal testID="request-network" style={{ fontWeight: '700', color: mode ? accent : c.mutedForeground }}>{netLabel(network)}</AppText>

      {!mode ? <View style={{ gap: 10 }}>
        <Pressable testID="payment-action-request" accessibilityRole="button" accessibilityLabel={en ? 'Request' : 'Anfordern'}
          onPress={() => { reset(); setMode('request'); }}
          style={({ pressed }) => [st.choice, { backgroundColor: c.receiveSurface, borderColor: c.receiveBorder, opacity: pressed ? .7 : 1 }]}>
          <Feather name="arrow-down-left" size={22} color={c.receive} />
          <AppText literal style={{ color: c.receive, fontWeight: '600' }}>{en ? 'Request' : 'Anfordern'}</AppText>
        </Pressable>
        <Pressable testID="payment-action-offer" accessibilityRole="button" accessibilityLabel={en ? 'Offer' : 'Anbieten'}
          onPress={() => { reset(); setMode('offer'); }}
          style={({ pressed }) => [st.choice, { backgroundColor: c.sendSurface, borderColor: c.sendBorder, opacity: pressed ? .7 : 1 }]}>
          <Feather name="arrow-up-right" size={22} color={c.primary} />
          <AppText literal style={{ color: c.primary, fontWeight: '600' }}>{en ? 'Offer' : 'Anbieten'}</AppText>
        </Pressable>
      </View> : !wallet.ready ? <AppText literal testID="request-wallet-loading" variant="small" style={{ color: c.mutedForeground }}>{en ? 'Loading wallet…' : 'Wallet wird geladen…'}</AppText>
      : wallet.error ? <Notice error>{wallet.error}</Notice>
      : !wallet.available ? <Notice error>{en ? 'Wallet not available in this session. Update the app or unlock a normal session.' : 'Wallet in dieser Sitzung nicht verfügbar. App aktualisieren oder normale Sitzung entsperren.'}</Notice>
      : !own ? <Notice error>{en ? 'Create a wallet for this network in Wallet first.' : 'Zuerst in der Wallet eine Wallet für dieses Netzwerk erstellen.'}</Notice>
      : !own.backedUp ? <Notice error>{en ? 'Back up this wallet first.' : 'Zuerst diese Wallet sichern.'}</Notice>
      : <Card tone={tone} style={{ gap: 10 }}>
        {mode === 'request' ? <>
          <AppText literal variant="small" style={{ color: c.mutedForeground }}>{en ? 'To your address' : 'An deine Adresse'}</AppText>
          <AppText literal variant="small" accessibilityLabel={own.address} style={{ fontFamily: 'Menlo' }}>{short(own.address).replace('…', '...')}</AppText>
        </> : <>
          <AppText literal variant="small" style={{ color: c.mutedForeground }}>{en ? 'From your address' : 'Von deiner Adresse'}</AppText>
          <AppText literal variant="small" accessibilityLabel={own.address} style={{ fontFamily: 'Menlo' }}>{short(own.address).replace('…', '...')}</AppText>
        </>}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {ASSETS.map(a => <View key={a} style={{ flex: 1 }}><Action tone={tone} label={a} secondary={asset !== a} disabled={busy} onPress={() => setAsset(a)} /></View>)}
        </View>
        <TextInput testID="request-amount" value={amount} editable={!busy} onChangeText={v => { setError(null); setAmount(v.replace(/[^\d.,]/g, '')); }} keyboardType="decimal-pad"
          placeholder="0.00" placeholderTextColor={c.mutedForeground} style={[st.input, { color: c.foreground, borderColor: error ? c.destructive : mode === 'offer' ? c.sendBorder : c.receiveBorder, backgroundColor: c.secondary }]} />
        {mode === 'offer' && <>
          <View style={{ gap: 4 }}>
            <Row k={en ? 'Valid' : 'Gültig'} v={en ? '5 min, single use' : '5 Min., einmalig'} />
            <Row k={en ? 'Max fee' : 'Max. Gebühr'} v="0.001 XLM" />
            <Row k={en ? 'To' : 'An'} v={en ? 'Address set by recipient on accept' : 'Adresse vom Empfänger beim Annehmen'} />
          </View>
          <AppText literal variant="small" style={{ color: c.mutedForeground }}>{en ? 'Pays automatically once accepted. Void after app background, lock, restart, network or wallet change. Delivery not guaranteed.' : 'Zahlt automatisch nach Annahme. Ungültig nach Hintergrund, Sperre, Neustart, Netz- oder Walletwechsel. Zustellung nicht garantiert.'}</AppText>
          {nativePin ? <AppText literal testID="offer-native-pin" variant="small" style={{ color: c.mutedForeground }}>{en ? 'Review and confirm with your app PIN on the next screen.' : 'Im nächsten Schritt prüfen und mit App-PIN bestätigen.'}</AppText> : <>
          <AppText literal variant="small" style={{ color: c.mutedForeground }}>{en ? 'App PIN' : 'App-PIN'}</AppText>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <TextInput testID="offer-pin" value={pin} editable={!busy} maxLength={8} onChangeText={v => setPin(v.replace(/\D/g, '').slice(0, 8))} secureTextEntry={!reveal}
              keyboardType="number-pad" autoComplete="off" autoCorrect={false} textContentType="none" importantForAutofill="no" contextMenuHidden
              onSubmitEditing={() => void create()} accessibilityLabel={en ? 'App PIN' : 'App-PIN'}
              style={[st.input, { flex: 1, color: c.foreground, borderColor: c.border, backgroundColor: c.secondary }]} />
            <Pressable testID="offer-pin-reveal" accessibilityRole="button" accessibilityLabel={reveal ? (en ? 'Hide PIN' : 'PIN verbergen') : (en ? 'Show PIN' : 'PIN anzeigen')}
              onPress={() => setReveal(r => !r)} hitSlop={10} style={[st.eye, { borderColor: c.border, backgroundColor: c.secondary }]}>
              <Feather name={reveal ? 'eye-off' : 'eye'} size={22} color={c.mutedForeground} />
            </Pressable>
          </View>
          </>}
        </>}
        {error && <Notice error>{error}</Notice>}
        <Action testID="request-create" tone={tone} icon={mode === 'offer' ? 'check' : 'send'} busy={busy}
          label={mode === 'offer' ? (en ? 'Approve & send' : 'Freigeben & senden') : (en ? 'Send request' : 'Anforderung senden')}
          disabled={!amount || busy || (mode === 'offer' && !nativePin && !pin)} onPress={() => void create()} />
      </Card>}
      <AppText literal variant="small" style={{ color: c.mutedForeground }}>{en ? 'Sent encrypted as a message. The payment itself is public on-chain.' : 'Wird verschlüsselt als Nachricht gesendet. Die Zahlung selbst ist öffentlich.'}</AppText>
    </ScrollView>
    </View>
    </View>
  </Modal>;
}
const st = StyleSheet.create({
  choice: { borderWidth: 1, borderRadius: tokens.radius.md, minHeight: tokens.touch.button, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 16 },
  input: { ...textStyles.body, borderWidth: 1, borderRadius: tokens.radius.md, minHeight: tokens.touch.button, paddingHorizontal: tokens.space.lg },
  eye: { width: 56, height: 56, borderWidth: 1, borderRadius: tokens.radius.md, alignItems: 'center', justifyContent: 'center' },
});
