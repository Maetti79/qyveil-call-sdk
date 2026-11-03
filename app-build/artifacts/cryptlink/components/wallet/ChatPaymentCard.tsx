import React, { useEffect, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useVault } from '@/providers/VaultProvider';
import { Action, AppText, Notice } from '@/components/ui';
import type { BrowserPaymentResult } from '@/lib/wallet/browser-wallet';
import { useChatWallet, acceptChatOffer, payNativeChatRequest, verifyChatReceipt, sendPaymentReceipt } from '@/lib/wallet/chat-wallet';
import { encodeChatPayment, paymentMemo, type ChatPayment } from '@/lib/wallet/chat-payment';
import { walletNetwork } from '@/lib/wallet/stellar';
import { BrowserPaymentModal } from './BrowserPaymentModal';
import { netLabel, short, walletError, useWipeOnBackground } from './browser-wallet-ui';
import { sendChatPayment } from './chat-payment-draft';

// Reopening a card observes the SAME result instead of spending again or
// remaining stuck on "Paying". Native grants and the ledger journal also
// enforce single use across component and application lifecycles.
const acceptRuns = new Map<string, Promise<BrowserPaymentResult>>();

export function ChatPaymentCard({ payment, connection, english: en, outgoing = false, modalOnly = false, onClose }: {
  payment: ChatPayment; connection: string; english: boolean; outgoing?: boolean; modalOnly?: boolean; onClose?: () => void;
}) {
  const c = useColors(); const { settings } = useVault();
  const selected = (() => { try { return walletNetwork(settings.walletNetwork); } catch { return 'testnet' as const; } })();
  const [paying, setPaying] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(modalOnly);
  const [paid, setPaid] = useState<BrowserPaymentResult | null>(null);
  const [payErr, setPayErr] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<'idle' | 'busy' | 'sent' | 'err'>('idle');
  const [accepting, setAccepting] = useState<'idle' | 'busy' | 'sent' | 'err'>('idle');
  const [verified, setVerified] = useState<'idle' | 'busy' | 'ok' | 'no' | 'err'>('idle');
  const alive = useRef(true);
  const key = JSON.stringify([connection, payment.kind, payment.id, payment.network, payment.source,
    payment.destination, payment.asset, payment.amount, payment.expiresAt, payment.hash]);
  const keyRef = useRef(key); keyRef.current = key;
  const started = useRef<string | null>(null);
  const busyRef = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { setPaid(null); setPayErr(null); setReceipt('idle'); setAccepting('idle'); setVerified('idle'); setDetailsOpen(modalOnly); setPaying(false); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const epoch = useRef(0);
  const closeDetails = () => { epoch.current++; setPaying(false); setDetailsOpen(false); onClose?.(); };
  useWipeOnBackground(() => { epoch.current++; setPaying(false); if (detailsOpen || modalOnly) closeDetails(); });

  const kind = payment.kind;
  const isReceipt = kind === 'receipt';
  const isWeb = Platform.OS === 'web';
  const wallet = useChatWallet(payment.network);
  const mismatch = payment.network !== selected;
  const web = wallet.available && wallet.ready && !wallet.error; // eligible wallet session (web or native)
  const own = web && !mismatch && wallet.own?.network === payment.network ? wallet.own : null;
  const self = own?.address === payment.destination;
  const expired = (kind === 'offer' || kind === 'accept') && (payment.expiresAt ?? 0) * 1000 < Date.now();
  const stop = (e: { stopPropagation?: () => void }) => e.stopPropagation?.();
  const live = (k: string, e = epoch.current) => alive.current && keyRef.current === k && epoch.current === e;

  const sendReceipt = (r: BrowserPaymentResult, k: string) => {
    if (r.status !== 'confirmed' || !r.hash) return;
    if (!live(k)) return;
    setReceipt('busy');
    void sendPaymentReceipt(connection, payment, r).then(() => live(k) && setReceipt('sent'), () => live(k) && setReceipt('err'));
  };

  // Incoming accept of our own offer: pay once, under the core's single-use preapproval.
  useEffect(() => {
    if (kind !== 'accept' || outgoing || !settings.stellarWallet || !web || !own || mismatch || started.current === key) return;
    started.current = key;
    const k = key, e0 = epoch.current;
    setPayErr(null);
    if (!acceptRuns.has(key)) {
      const run = acceptChatOffer(connection, payment, en);
      acceptRuns.set(key, run);
      void run.catch(() => { if (acceptRuns.get(key) === run) acceptRuns.delete(key); });
      if (acceptRuns.size > 256) acceptRuns.delete(acceptRuns.keys().next().value!);
    }
    void acceptRuns.get(key)!.then(r => { if (!live(k, e0)) return; setPaid(r); sendReceipt(r, k); },
      e => { if (live(k, e0)) setPayErr(walletError(e, en)); });
  }, [key, kind, outgoing, web, !!own, mismatch, settings.stellarWallet]); // eslint-disable-line react-hooks/exhaustive-deps

  const accept = () => {
    if (!own?.backedUp || busyRef.current || (payment.expiresAt ?? 0) * 1000 <= Date.now() || mismatch || outgoing) return;
    busyRef.current = true; setAccepting('busy');
    const k = key;
    let text: string;
    try { text = encodeChatPayment({ ...payment, kind: 'accept', destination: own.address }); } catch { busyRef.current = false; setAccepting('err'); return; }
    void sendChatPayment(connection, text).then(() => live(k) && setAccepting('sent'), () => live(k) && setAccepting('err'))
      .finally(() => { busyRef.current = false; });
  };

  const title = isReceipt ? (en ? 'Payment receipt' : 'Zahlungsbeleg') : kind === 'offer' ? (en ? 'Payment offer' : 'Zahlungsangebot')
    : kind === 'accept' ? (en ? 'Offer accepted' : 'Angebot angenommen') : (en ? 'Payment request' : 'Zahlungsanforderung');
  const icon = isReceipt ? 'file-text' : kind === 'offer' ? 'arrow-up-right' : kind === 'accept' ? 'check-circle' : 'arrow-down-left';
  const muted = (t: string, id?: string) => <AppText literal testID={id} variant="small" style={{ color: c.mutedForeground }}>{t}</AppText>;
  const nativeNote = !wallet.ready ? muted(en ? 'Loading wallet…' : 'Wallet wird geladen…', 'chat-payment-wallet-loading')
    : wallet.error ? <Notice error>{wallet.error}</Notice>
    : muted(en ? 'Wallet not available in this session. Update the app or unlock a normal session.' : 'Wallet in dieser Sitzung nicht verfügbar. App aktualisieren oder normale Sitzung entsperren.');
  const payNative = () => {
    if (busyRef.current || !own || mismatch || outgoing) return;
    busyRef.current = true; setPaying(true); setPayErr(null);
    const k = key, e0 = epoch.current;
    void payNativeChatRequest(payment, en).then(r => { if (!live(k, e0)) return; setPaid(r); sendReceipt(r, k); },
      e => { if (live(k, e0)) setPayErr(walletError(e, en)); })
      .finally(() => { busyRef.current = false; if (live(k)) setPaying(false); });
  };
  const netNote = <Notice error>{en ? `For ${netLabel(payment.network)}. Switch network in Settings.` : `Für ${netLabel(payment.network)}. Netzwerk in den Einstellungen wechseln.`}</Notice>;

  let actions: React.ReactNode = null;
  if (kind === 'request' && !paid) {
    actions = !settings.stellarWallet ? null : mismatch ? netNote : !web ? nativeNote
      : self || outgoing ? muted(en ? 'Your own request.' : 'Deine eigene Anforderung.')
      : <>
        <Action testID="chat-payment-pay" icon="arrow-up" label={en ? 'Pay' : 'Bezahlen'} busy={!isWeb && paying} disabled={!own || (!isWeb && paying)}
          onPress={() => isWeb ? setPaying(true) : payNative()} />
        {!isWeb && payErr && <Notice error>{payErr}</Notice>}
      </>;
  } else if (kind === 'offer') {
    actions = outgoing ? muted(expired ? (en ? 'Expired.' : 'Abgelaufen.') : (en ? 'Waiting for acceptance.' : 'Wartet auf Annahme.'))
      : !settings.stellarWallet ? muted(en ? 'Set up and back up a wallet on this network to accept.' : 'Zum Annehmen Wallet in diesem Netz einrichten und sichern.')
      : mismatch ? netNote : !web ? nativeNote : !own?.backedUp ? muted(en ? 'Set up and back up a wallet on this network to accept.' : 'Zum Annehmen Wallet in diesem Netz einrichten und sichern.')
      : mismatch ? netNote : expired ? muted(en ? 'Expired.' : 'Abgelaufen.')
      : accepting === 'sent' ? muted(en ? 'Accepted. Not a ledger confirmation – wait for the receipt.' : 'Angenommen. Keine Ledger-Bestätigung – Beleg abwarten.')
      : <>
        {muted(`${en ? 'Receive at' : 'Empfang an'} ${short(own.address)}`)}
        <Action testID="chat-payment-accept" tone="receive" icon="check" label={en ? 'Accept' : 'Annehmen'} busy={accepting === 'busy'} disabled={accepting === 'busy'} onPress={accept} />
        {accepting === 'err' && <Notice error>{en ? 'Not sent. Try again.' : 'Nicht gesendet. Erneut versuchen.'}</Notice>}
      </>;
  } else if (kind === 'accept' && !paid) {
    actions = outgoing ? muted(en ? 'Waiting for payment. Not confirmed.' : 'Wartet auf Zahlung. Nicht bestätigt.')
      : !settings.stellarWallet ? muted(en ? 'Wallet inactive. No payment.' : 'Wallet inaktiv. Keine Zahlung.') : mismatch ? netNote : !web ? nativeNote
      : !own ? muted(en ? 'Wallet inactive. No payment.' : 'Wallet inaktiv. Keine Zahlung.')
      : payErr ? <Notice error>{payErr}</Notice> : muted(en ? 'Paying…' : 'Zahlung läuft…', 'chat-payment-auto');
  }

  const moneyOut = kind === 'request' || kind === 'accept' ? !outgoing : outgoing;
  return <View onStartShouldSetResponder={() => true} onTouchEnd={stop}>
    {!modalOnly && <Pressable testID="chat-payment-summary" accessibilityRole="button"
      accessibilityLabel={`${payment.asset} ${payment.amount} · ${moneyOut ? (en ? 'Outgoing payment' : 'Ausgehende Zahlung') : (en ? 'Incoming payment' : 'Eingehende Zahlung')}`}
      onPress={() => setDetailsOpen(true)} style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Feather name={moneyOut ? 'arrow-up-right' : 'arrow-down-left'} size={20} color={moneyOut ? c.primary : c.receive} />
      <AppText literal style={{ fontWeight: '600' }}>{payment.asset} {payment.amount}</AppText>
    </Pressable>}
    {detailsOpen && <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={closeDetails}>
    <ScrollView style={{ backgroundColor: c.background }} contentContainerStyle={{ padding: 22, paddingBottom: 48, gap: 12 }} keyboardShouldPersistTaps="handled">
    <View style={{ alignItems: 'flex-end' }}>
      <Pressable testID="chat-payment-details-close" accessibilityRole="button" accessibilityLabel={en ? 'Close' : 'Schließen'}
        onPress={closeDetails} style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}>
        <Feather name="x" size={24} color={c.mutedForeground} />
      </Pressable>
    </View>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Feather name={icon} size={18} color={isReceipt || kind === 'offer' ? c.primary : c.receive} />
      <AppText literal style={{ fontWeight: '700', flex: 1 }}>{title}</AppText>
    </View>
    <AppText literal variant="title" testID="chat-payment-amount">{payment.amount} {payment.asset}</AppText>
    <AppText literal variant="small" style={{ color: payment.network === 'mainnet' ? c.primary : c.mutedForeground, fontWeight: '600' }}>{netLabel(payment.network)}</AppText>
    {!!payment.source && <AppText literal variant="small" selectable style={{ fontFamily: 'Menlo', color: c.mutedForeground }}>{en ? 'From ' : 'Von '}{short(payment.source)}</AppText>}
    {!!payment.destination && <AppText literal variant="small" selectable style={{ fontFamily: 'Menlo', color: c.mutedForeground }}>{en ? 'To ' : 'An '}{short(payment.destination)}</AppText>}
    {isReceipt && <>
      <AppText literal variant="small" selectable style={{ fontFamily: 'Menlo', color: c.mutedForeground }}>Hash {payment.hash}</AppText>
      <AppText literal testID="chat-receipt-status" variant="small" style={{ fontWeight: '600', color: verified === 'ok' ? c.primary : verified === 'no' ? c.destructive : c.mutedForeground }}>
        {verified === 'ok' ? (en ? 'Verified on ledger' : 'Im Ledger bestätigt') : verified === 'no' ? (en ? 'Does not match ledger' : 'Passt nicht zum Ledger') : verified === 'err' ? (en ? 'Check failed – unverified' : 'Prüfung fehlgeschlagen – unbestätigt') : (en ? 'Unverified claim' : 'Unbestätigte Angabe')}</AppText>
      {verified !== 'ok' && <Action secondary icon="search" label={en ? 'Verify via Horizon' : 'Über Horizon prüfen'} busy={verified === 'busy'}
        onPress={() => { if (verified === 'busy') return; const k = key; setVerified('busy'); void verifyChatReceipt(payment).then((ok: boolean) => live(k) && setVerified(ok ? 'ok' : 'no'), () => live(k) && setVerified('err')); }} />}
    </>}
    {actions}
    {paid && <Notice error={paid.status === 'failed'}>{paid.status === 'confirmed' ? (en ? 'Paid. Confirmed on ledger.' : 'Bezahlt. Im Ledger bestätigt.')
      : paid.status === 'pending' ? (en ? 'Pending – NOT confirmed. Check in Wallet.' : 'Offen – NICHT bestätigt. In der Wallet prüfen.') : (en ? 'Payment failed.' : 'Zahlung fehlgeschlagen.')}</Notice>}
    {receipt === 'busy' && muted(en ? 'Sending receipt…' : 'Beleg wird gesendet…')}
    {receipt === 'sent' && muted(en ? 'Receipt sent.' : 'Beleg gesendet.')}
    {receipt === 'err' && paid && <Action secondary icon="file-text" label={en ? 'Retry receipt' : 'Beleg erneut senden'} onPress={() => sendReceipt(paid, key)} />}
    {isWeb && paying && <BrowserPaymentModal network={payment.network}
      prefill={{ destination: payment.destination, asset: payment.asset, amount: payment.amount, memo: paymentMemo(payment.id), locked: true }}
      onClose={() => setPaying(false)} onResult={r => { if (!live(key) || !own) return; setPaid(r); sendReceipt(r, key); }} />}
    </ScrollView>
    </Modal>}
  </View>;
}
