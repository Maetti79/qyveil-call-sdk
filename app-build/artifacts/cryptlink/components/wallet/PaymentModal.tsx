import React, { useEffect, useRef, useState } from 'react';
import { AppState, Modal, Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { tokens } from '@/constants/colors';
import { useLanguage } from '@/providers/LanguageProvider';
import { Action, AppText, Card, IconAction, Notice } from '@/components/ui';
import { textStyles } from '@/constants/typography';
import { short } from '@/components/wallet/browser-wallet-ui';
import { assertWalletReadAccess, executeNativeWalletPayment, walletPaymentAvailable, type NativeWalletPaymentResult } from '@/lib/wallet/native-security';
import { preparePayment, type PaymentDraft, type PaymentInput } from '@/lib/wallet/payment';
import { fetchPaymentEvidence } from '@/lib/wallet/payment-query';
import type { AssetCode, WalletNetwork } from '@/lib/wallet/stellar';

export type PaymentAccount = { address: string; network: WalletNetwork; activated: boolean };
type MemoType = 'none' | 'text' | 'id';
const CODES: AssetCode[] = ['XLM', 'USDC', 'EURC'];
const REVIEW_SECONDS = 30;

const copy = {
  de: {
    title: 'Zahlung vorbereiten', review: 'Zahlung prüfen', close: 'Schließen', back: 'Bearbeiten',
    noSign: 'Senden erst nach deiner Bestätigung im nativen iPhone-Dialog mit App-PIN.',
    send: 'Im iPhone-Dialog bestätigen & senden', sending: 'Warte auf iPhone-Bestätigung …',
    sendUpdate: 'Senden benötigt einen neuen iPhone-Build',
    updateBody: 'Dieser Build bzw. der Browser kann nicht signieren. Die Prüfung bleibt ein unsignierter Entwurf.',
    confirmed: 'Bestätigt vom Netzwerk', confirmedBody: 'Konto im Wallet über „Aktualisieren“ neu abfragen (mit Horizon-Zustimmung).',
    pending: 'Status ungewiss – nicht erneut senden', pendingBody: 'Die Transaktion wurde möglicherweise übermittelt. Keine neue Zahlung starten. Später Konto aktualisieren und den Hash prüfen.',
    failed: 'Fehlgeschlagen', failedBody: 'Laut Netzwerk nicht ausgeführt. Konto aktualisieren, bevor du es erneut versuchst.',
    txHash: 'Transaktions-Hash', done: 'Fertig',
    unverified: 'Besitz des Quellkontos ist nicht bestätigt.',
    from: 'Von', to: 'Empfänger', toPh: 'G… Empfängeradresse (56 Zeichen)', asset: 'Asset', amount: 'Betrag', amountPh: '0.00',
    memo: 'Memo', memoNone: 'Kein', memoText: 'Text', memoId: 'ID', memoTextPh: 'Bis 28 Byte', memoIdPh: 'Ganzzahl',
    activate: 'Empfängerkonto aktivieren', activateBody: 'Nur XLM ohne Memo; Betrag muss die Mindestreserve decken.',
    consent: 'Abfrage über Horizon erlauben', consentBody: (h: string) => `${h} sieht deine Adresse, die Empfängeradresse und deine IP-Adresse.`,
    prepare: 'Zahlung prüfen', checking: 'Wird geprüft …',
    noTransfer: 'Es wurde nichts übertragen.', noTransferBody: 'Diese Prüfung ist ein unsignierter Entwurf. Gesendet wird nur nach ausdrücklicher Bestätigung im iPhone-Dialog.',
    op: 'Vorgang', payment: 'Zahlung', createAccount: 'Kontoaktivierung', issuer: 'Herausgeber', fee: 'Max. Netzwerkgebühr',
    sequence: 'Sequenznummer', valid: 'Gültigkeit', hash: 'Entwurfs-Hash', network: 'Netzwerk',
    expiresIn: (n: number) => `Prüfung läuft in ${n} s ab`, expired: 'Prüfung abgelaufen. Erneut prüfen, um aktuelle Daten zu laden.',
    signLater: 'Signieren – noch nicht verfügbar', again: 'Erneut prüfen',
    hint: 'Netzwerkdaten stammen von Horizon und sind Beobachtungen, kein Beweis.',
    errors: {
      INVALID_ADDRESS: 'Keine gültige öffentliche Stellar-Adresse (G…).', SAME_ACCOUNT: 'Empfänger entspricht dem Quellkonto.',
      INVALID_AMOUNT: 'Ungültiger Betrag (größer 0, höchstens 7 Nachkommastellen).', INVALID_MEMO: 'Ungültiges Memo.',
      UNSUPPORTED_ASSET_OPERATION: 'Dieses Asset kann hier nicht gesendet werden.', STALE_ACCOUNT: 'Kontodaten veraltet. Erneut prüfen.',
      FEE_LIMIT: 'Netzwerkgebühr über dem erlaubten Limit.', SOURCE_NOT_ACTIVE: 'Quellkonto ist nicht aktiviert.',
      INVALID_SEQUENCE: 'Ungültige Sequenznummer.', UNSUPPORTED_ACCOUNT: 'Multisig- oder gesponserte Konten werden nicht unterstützt.',
      INSUFFICIENT_XLM: 'Nicht genug verfügbare XLM für Betrag und Gebühr.', INSUFFICIENT_ASSET: 'Nicht genug verfügbares Guthaben.',
      DESTINATION_NOT_ACTIVE: 'Empfängerkonto ist nicht aktiviert. Aktivierung wählen, falls beabsichtigt.',
      INVALID_ACTIVATION: 'Aktivierung nur mit XLM und ohne Memo.', ACTIVATION_RESERVE: 'Betrag deckt die Mindestreserve nicht.',
      DESTINATION_ALREADY_ACTIVE: 'Empfängerkonto ist bereits aktiv. Aktivierung abwählen.', MEMO_REQUIRED: 'Empfänger verlangt ein Memo.',
      DESTINATION_TRUSTLINE: 'Empfänger hat keine Trustline für dieses Asset.', DESTINATION_UNAUTHORIZED: 'Empfänger ist für dieses Asset nicht autorisiert.',
      DESTINATION_CAPACITY: 'Empfänger kann diesen Betrag nicht aufnehmen (Limit).', INVALID_OPERATION: 'Ungültiger Vorgang.',
      NETWORK: 'Horizon nicht erreichbar.', WRONG_NETWORK: 'Antwort passt nicht zum gewählten Netzwerk.', INVALID_RESPONSE: 'Ungültige Antwort von Horizon.',
      NATIVE_REQUIRED: 'Für den Wallet-Zugriff ist ein neuer iPhone-Build erforderlich.', WALLET_LOCKED: 'Wallet-Zugriff gesperrt. App mit der normalen App-PIN erneut entsperren.',
      WALLET_CANCELLED: 'Abgebrochen. Es wurde nichts gesendet.', WALLET_REJECTED: 'Vom iPhone abgelehnt. Es wurde nichts gesendet.', WALLET_NOT_FOUND: 'Keine gespeicherte Wallet für dieses Konto.',
      SEND_UNKNOWN: 'Senden fehlgeschlagen. Vor einem neuen Versuch Konto aktualisieren.',
    } as Record<string, string>,
  },
  en: {
    title: 'Prepare payment', review: 'Review payment', close: 'Close', back: 'Edit',
    noSign: 'Send only after confirming in the native iPhone dialog with your app PIN.',
    send: 'Confirm & send in iPhone dialog', sending: 'Waiting for iPhone confirmation …',
    sendUpdate: 'Sending requires a new iPhone build',
    updateBody: 'This build or the browser cannot sign. The review stays an unsigned draft.',
    confirmed: 'Confirmed by the network', confirmedBody: 'Re-query the account in the wallet with “Refresh” (requires Horizon consent).',
    pending: 'Status uncertain – do not send again', pendingBody: 'The transaction may have been submitted. Do not start a new payment. Refresh the account later and check the hash.',
    failed: 'Failed', failedBody: 'The network did not execute it. Refresh the account before trying again.',
    txHash: 'Transaction hash', done: 'Done',
    unverified: 'Ownership of the source account is not verified.',
    from: 'From', to: 'Recipient', toPh: 'G… recipient address (56 characters)', asset: 'Asset', amount: 'Amount', amountPh: '0.00',
    memo: 'Memo', memoNone: 'None', memoText: 'Text', memoId: 'ID', memoTextPh: 'Up to 28 bytes', memoIdPh: 'Integer',
    activate: 'Activate recipient account', activateBody: 'XLM only, no memo; amount must cover the minimum reserve.',
    consent: 'Allow Horizon query', consentBody: (h: string) => `${h} sees your address, the recipient address and your IP address.`,
    prepare: 'Prepare payment', checking: 'Checking …',
    noTransfer: 'Nothing has been transferred.', noTransferBody: 'This review is an unsigned draft. Nothing is sent without explicit confirmation in the iPhone dialog.',
    op: 'Operation', payment: 'Payment', createAccount: 'Account activation', issuer: 'Issuer', fee: 'Max network fee',
    sequence: 'Sequence number', valid: 'Validity', hash: 'Draft hash', network: 'Network',
    expiresIn: (n: number) => `Review expires in ${n} s`, expired: 'Review expired. Prepare again to load current data.',
    signLater: 'Signing – not yet available', again: 'Prepare again',
    hint: 'Network data comes from Horizon and is an observation, not proof.',
    errors: {
      INVALID_ADDRESS: 'Not a valid public Stellar address (G…).', SAME_ACCOUNT: 'Recipient equals the source account.',
      INVALID_AMOUNT: 'Invalid amount (greater than 0, at most 7 decimals).', INVALID_MEMO: 'Invalid memo.',
      UNSUPPORTED_ASSET_OPERATION: 'This asset cannot be sent here.', STALE_ACCOUNT: 'Account data is stale. Prepare again.',
      FEE_LIMIT: 'Network fee above the allowed limit.', SOURCE_NOT_ACTIVE: 'Source account is not activated.',
      INVALID_SEQUENCE: 'Invalid sequence number.', UNSUPPORTED_ACCOUNT: 'Multisig or sponsored accounts are not supported.',
      INSUFFICIENT_XLM: 'Not enough available XLM for amount and fee.', INSUFFICIENT_ASSET: 'Not enough available balance.',
      DESTINATION_NOT_ACTIVE: 'Recipient account is not activated. Choose activation if intended.',
      INVALID_ACTIVATION: 'Activation only with XLM and no memo.', ACTIVATION_RESERVE: 'Amount does not cover the minimum reserve.',
      DESTINATION_ALREADY_ACTIVE: 'Recipient account is already active. Turn off activation.', MEMO_REQUIRED: 'Recipient requires a memo.',
      DESTINATION_TRUSTLINE: 'Recipient has no trustline for this asset.', DESTINATION_UNAUTHORIZED: 'Recipient is not authorized for this asset.',
      DESTINATION_CAPACITY: 'Recipient cannot hold this amount (limit).', INVALID_OPERATION: 'Invalid operation.',
      NETWORK: 'Horizon unreachable.', WRONG_NETWORK: 'Response does not match the selected network.', INVALID_RESPONSE: 'Invalid response from Horizon.',
      NATIVE_REQUIRED: 'Wallet access requires a new iPhone build.', WALLET_LOCKED: 'Wallet access is locked. Unlock the app again with your normal app PIN.',
      WALLET_CANCELLED: 'Cancelled. Nothing was sent.', WALLET_REJECTED: 'Rejected by the iPhone. Nothing was sent.', WALLET_NOT_FOUND: 'No saved wallet for this account.',
      SEND_UNKNOWN: 'Sending failed. Refresh the account before trying again.',
    } as Record<string, string>,
  },
};

const nowSec = () => Math.floor(Date.now() / 1000);

export function PaymentModal({ account, onClose }: { account: PaymentAccount; onClose: () => void }) {
  const c = useColors(); const insets = useSafeAreaInsets();
  const { language } = useLanguage(); const en = language === 'en'; const s = copy[en ? 'en' : 'de'];
  const [destination, setDestination] = useState('');
  const [asset, setAsset] = useState<AssetCode>('XLM');
  const [amount, setAmount] = useState('');
  const [memoType, setMemoType] = useState<MemoType>('none');
  const [memoValue, setMemoValue] = useState('');
  const [activate, setActivate] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<PaymentDraft | null>(null);
  const [expiresAt, setExpiresAt] = useState(0);
  const [now, setNow] = useState(nowSec());
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<NativeWalletPaymentResult | null>(null);
  const sendingRef = useRef(false);
  const canSign = walletPaymentAvailable(account.network);
  const gen = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const closeRef = useRef(onClose); closeRef.current = onClose;

  const cancel = () => { if (sendingRef.current) return; gen.current++; abort.current?.abort(); abort.current = null; setBusy(false); };
  const invalidate = () => { cancel(); setDraft(null); setError(null); };
  const close = () => { if (sendingRef.current) return; cancel(); setDraft(null); closeRef.current(); };

  useEffect(() => {
    const sub = AppState.addEventListener('change', st => { if (st !== 'active' && !sendingRef.current) close(); });
    return () => { sub.remove(); gen.current++; abort.current?.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { invalidate(); setConsent(false); }, [account.address, account.network]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!draft) return;
    const t = setInterval(() => setNow(nowSec()), 1000);
    return () => clearInterval(t);
  }, [draft]);
  const remaining = draft ? Math.max(0, expiresAt - now) : 0;
  const expired = !!draft && remaining === 0 && !sending;
  useEffect(() => { if (expired && !sendingRef.current) { setDraft(null); setError('EXPIRED'); } }, [expired]);

  const edit = <T,>(fn: (v: T) => void) => (v: T) => { invalidate(); fn(v); };
  const canPrepare = consent && !busy && !sending && destination.length === 56 && amount.length > 0 && (memoType === 'none' || memoValue.length > 0);

  async function prepare() {
    if (!canPrepare || AppState.currentState !== 'active') return;
    cancel();
    const g = ++gen.current; const ctl = new AbortController(); abort.current = ctl;
    setBusy(true); setError(null); setDraft(null);
    const memo: PaymentInput['memo'] = memoType === 'none' ? { type: 'none' } : { type: memoType, value: memoValue };
    const input: PaymentInput = { network: account.network, source: account.address, destination, asset, amount, memo, activateDestination: activate };
    try {
      // Native read access must be confirmed before any address leaves the device.
      await assertWalletReadAccess();
      if (g !== gen.current || ctl.signal.aborted) return;
      const evidence = await fetchPaymentEvidence(account.network, account.address, destination, ctl.signal);
      if (g !== gen.current || ctl.signal.aborted || AppState.currentState !== 'active') return;
      const t = nowSec();
      const d = preparePayment(input, evidence, t);
      setDraft(d); setNow(t);
      setExpiresAt(Math.min(evidence.observedAt + REVIEW_SECONDS, d.maxTime, t + REVIEW_SECONDS));
    } catch (e) {
      if (g !== gen.current) return;
      const m = e instanceof Error ? e.message : '';
      setError(m in s.errors ? m : 'INVALID_RESPONSE');
    } finally {
      if (g === gen.current) { setBusy(false); abort.current = null; }
    }
  }

  async function send() {
    if (!draft || expired || !canSign || sendingRef.current || result || AppState.currentState !== 'active') return;
    const d = draft;
    sendingRef.current = true; setSending(true); setError(null);
    try {
      // Native reconstructs, validates, confirms (PIN) and signs; JS only passes the reviewed intent.
      const r = await executeNativeWalletPayment({
        action: 'payment', network: d.network, source: d.source, destination: d.destination, asset: d.asset, amount: d.amount,
        memo: d.memo.type === 'none' ? { type: 'none' } : { type: d.memo.type, value: d.memo.value }, activate: d.operation === 'createAccount',
      }, en);
      setResult(r); setDraft(null);
    } catch (e) {
      const m = e instanceof Error ? e.message : '';
      setError(m in s.errors ? m : 'SEND_UNKNOWN');
    } finally { sendingRef.current = false; setSending(false); }
  }

  const T = (p: React.ComponentProps<typeof AppText>) => <AppText literal {...p} />;
  const net = account.network === 'mainnet' ? 'Stellar Mainnet' : 'Stellar Testnet';
  const horizon = account.network === 'mainnet' ? 'horizon.stellar.org' : 'horizon-testnet.stellar.org';
  const fmt = (u: number) => new Date(u * 1000).toLocaleTimeString(en ? 'en-GB' : 'de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const seg = <V extends string>(items: [V, string][], value: V, set: (v: V) => void, tid: string) =>
    <View style={[st.seg, { borderColor: c.border, backgroundColor: c.card }]} accessibilityRole="tablist">
      {items.map(([k, label]) => { const on = k === value; return <Pressable key={k} testID={`${tid}-${k}`} accessibilityRole="tab" accessibilityState={{ selected: on }}
        disabled={busy} onPress={() => set(k)} style={[st.segItem, on && { backgroundColor: c.primary }]}>
        <T style={{ fontWeight: '600', color: on ? c.primaryForeground : c.foreground }}>{label}</T></Pressable>; })}
    </View>;
  const Row = ({ k, v, mono }: { k: string; v: string; mono?: boolean }) =>
    <View style={[st.kv, { borderTopColor: c.border }]}>
      <T variant="small" style={{ color: c.mutedForeground, width: 112 }}>{k}</T>
      <T variant="small" selectable style={[{ flex: 1, color: c.foreground, textAlign: 'right' }, mono && { fontFamily: 'Menlo' }]}>{v}</T>
    </View>;

  return <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
    <View style={{ flex: 1, backgroundColor: c.background, paddingTop: 8 }}>
      <View style={st.head}>
        <T variant="label" accessibilityRole="header" style={{ flex: 1, color: c.primary }}>{result ? s.txHash : draft ? s.review : s.title} · {net}</T>
        <IconAction icon="x" label={s.close} onPress={close} />
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 18, gap: 16, paddingBottom: insets.bottom + 34 }}>
        <View style={[st.banner, { borderColor: c.sendBorder }]}>
          <Feather name="lock" size={15} color={c.primary} style={{ marginTop: 2 }} />
          <T variant="small" style={{ flex: 1, color: c.foreground }}>{s.noSign}</T>
        </View>

        {!draft && !result && <>
          <Card style={{ gap: 6 }}>
            <T variant="small" style={{ color: c.mutedForeground }}>{s.from}</T>
            <T variant="small" style={{ fontFamily: 'Menlo', color: c.foreground }}>{short(account.address)}</T>
            <T variant="small" style={{ color: c.mutedForeground }}>{s.unverified}</T>
          </Card>
          <Card>
            <T style={{ fontWeight: '600' }}>{s.to}</T>
            <View style={[st.inputWrap, { borderColor: error === 'INVALID_ADDRESS' || error === 'SAME_ACCOUNT' ? c.destructive : c.border, backgroundColor: c.secondary }]}>
              <TextInput testID="payment-destination" value={destination} onChangeText={edit<string>(setDestination)}
                maxLength={128} autoCapitalize="characters" autoCorrect={false} autoComplete="off" spellCheck={false} importantForAutofill="no" textContentType="none"
                placeholder={s.toPh} placeholderTextColor={c.mutedForeground} accessibilityLabel={s.toPh} style={[st.input, textStyles.small, { color: c.foreground, fontFamily: textStyles.label.fontFamily }]} />
            </View>
            <T variant="small" style={{ color: c.mutedForeground }}>{destination.length}/56</T>
            <T style={{ fontWeight: '600' }}>{s.asset}</T>
            {seg(CODES.map(k => [k, k] as [AssetCode, string]), asset, edit<AssetCode>(setAsset), 'payment-asset')}
            <T style={{ fontWeight: '600' }}>{s.amount}</T>
            <View style={[st.inputWrap, { borderColor: error === 'INVALID_AMOUNT' ? c.destructive : c.border, backgroundColor: c.secondary }]}>
              <TextInput testID="payment-amount" value={amount} onChangeText={edit<string>(v => setAmount(v.replace(',', '.')))}
                keyboardType="decimal-pad" maxLength={20} placeholder={s.amountPh} placeholderTextColor={c.mutedForeground} accessibilityLabel={s.amount}
                style={[st.input, textStyles.body, { color: c.foreground }]} />
              <T style={{ paddingRight: 14, color: c.mutedForeground, fontWeight: '600' }}>{asset}</T>
            </View>
            <T style={{ fontWeight: '600' }}>{s.memo}</T>
            {seg<MemoType>([['none', s.memoNone], ['text', s.memoText], ['id', s.memoId]], memoType, edit<MemoType>(v => { setMemoType(v); setMemoValue(''); }), 'payment-memo')}
            {memoType !== 'none' && <View style={[st.inputWrap, { borderColor: error === 'INVALID_MEMO' || error === 'MEMO_REQUIRED' ? c.destructive : c.border, backgroundColor: c.secondary }]}>
              <TextInput testID="payment-memo-value" value={memoValue} onChangeText={edit<string>(setMemoValue)}
                maxLength={memoType === 'id' ? 20 : 28} keyboardType={memoType === 'id' ? 'number-pad' : 'default'} autoCorrect={false} autoCapitalize="none"
                placeholder={memoType === 'id' ? s.memoIdPh : s.memoTextPh} placeholderTextColor={c.mutedForeground} accessibilityLabel={s.memo}
                style={[st.input, { color: c.foreground }]} />
            </View>}
            <View style={[st.toggle]}>
              <View style={{ flex: 1, gap: 2 }}><T style={{ fontWeight: '600' }}>{s.activate}</T>
                <T variant="small" style={{ color: c.mutedForeground }}>{s.activateBody}</T></View>
              <Switch testID="payment-activate" value={activate} onValueChange={edit<boolean>(setActivate)} accessibilityLabel={s.activate}
                trackColor={{ true: c.primary, false: c.secondary }} thumbColor={c.foreground} />
            </View>
          </Card>
          <Card>
            <View style={st.toggle}>
              <View style={{ flex: 1, gap: 2 }}><T style={{ fontWeight: '600' }}>{s.consent}</T>
                <T variant="small" style={{ color: c.mutedForeground }}>{s.consentBody(horizon)}</T></View>
              <Switch testID="payment-consent" value={consent} onValueChange={edit<boolean>(setConsent)} accessibilityLabel={s.consent}
                trackColor={{ true: c.primary, false: c.secondary }} thumbColor={c.foreground} />
            </View>
          </Card>
          {error && !draft && <Notice error>{error === 'EXPIRED' ? s.expired : s.errors[error] ?? s.errors.INVALID_RESPONSE}</Notice>}
          <Action testID="payment-prepare" tone="send" icon="check-circle" label={busy ? s.checking : s.prepare} busy={busy} disabled={!canPrepare} onPress={() => void prepare()} />
          <T variant="small" style={{ color: c.mutedForeground, textAlign: 'center' }}>{s.hint}</T>
        </>}

        {draft && <>
          <Card tone="send" style={{ alignItems: 'center', gap: 4, paddingVertical: 22 }}>
            <T variant="small" style={{ color: c.mutedForeground }}>{draft.operation === 'createAccount' ? s.createAccount : s.payment}</T>
            <T variant="title" numberOfLines={1} adjustsFontSizeToFit style={{ color: c.foreground }}>{draft.amount} {draft.asset}</T>
            <T variant="small" accessibilityLabel={`${draft.source} → ${draft.destination}`} style={{ fontFamily: 'Menlo', color: c.mutedForeground }}>{short(draft.source)} → {short(draft.destination)}</T>
          </Card>
          <View style={[st.banner, { borderColor: c.receiveBorder }]} testID="payment-no-transfer">
            <Feather name="info" size={15} color={c.receive} style={{ marginTop: 2 }} />
            <View style={{ flex: 1, gap: 2 }}><T style={{ fontWeight: '700', color: c.foreground }}>{s.noTransfer}</T>
              <T variant="small" style={{ color: c.mutedForeground }}>{s.noTransferBody}</T></View>
          </View>
          <Card style={{ gap: 0, paddingVertical: 4 }}>
            <Row k={s.network} v={net} />
            <Row k={s.from} v={draft.source} mono />
            <Row k={s.to} v={draft.destination} mono />
            {draft.issuer && <Row k={s.issuer} v={draft.issuer} mono />}
            <Row k={s.memo} v={draft.memo.type === 'none' ? s.memoNone : `${draft.memo.type === 'id' ? 'ID' : 'Text'}: ${draft.memo.value}`} />
            <Row k={s.fee} v={`${draft.feeStroops} stroops`} mono />
            <Row k={s.sequence} v={draft.sequence} mono />
            <Row k={s.valid} v={`${fmt(draft.minTime)} – ${fmt(draft.maxTime)}`} />
            <Row k={s.hash} v={draft.hash} mono />
          </Card>
          <Notice>{s.unverified}</Notice>
          <T testID="payment-expiry" variant="small" style={{ color: remaining <= 10 ? c.destructive : c.mutedForeground, textAlign: 'center' }}>{s.expiresIn(remaining)}</T>
          {error && <Notice error>{s.errors[error] ?? s.errors.SEND_UNKNOWN}</Notice>}
          {canSign
            ? <Action testID="payment-send-native" tone="send" icon="send" label={sending ? s.sending : s.send} busy={sending} disabled={sending || expired} onPress={() => void send()} />
            : <>
              <Action testID="payment-sign-disabled" tone="send" icon="lock" label={s.sendUpdate} disabled onPress={() => undefined} />
              <T testID="payment-update-required" variant="small" style={{ color: c.mutedForeground, textAlign: 'center' }}>{s.updateBody}</T>
            </>}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}><Action testID="payment-edit" secondary icon="edit-2" label={s.back} disabled={sending} onPress={invalidate} /></View>
            <View style={{ flex: 1 }}><Action testID="payment-again" secondary icon="refresh-cw" label={s.again} disabled={!consent || sending} onPress={() => void prepare()} /></View>
          </View>
        </>}

        {result && <>
          <View testID={`payment-result-${result.status}`} style={[st.banner, { borderColor: result.status === 'confirmed' ? c.receiveBorder : c.sendBorder }]}>
            <Feather name={result.status === 'confirmed' ? 'check-circle' : result.status === 'pending' ? 'clock' : 'alert-triangle'} size={15}
              color={result.status === 'confirmed' ? c.receive : result.status === 'failed' ? c.destructive : c.primary} style={{ marginTop: 2 }} />
            <View style={{ flex: 1, gap: 2 }}><T style={{ fontWeight: '700', color: c.foreground }}>{s[result.status]}</T>
              <T variant="small" style={{ color: c.mutedForeground }}>{s[`${result.status}Body` as 'confirmedBody']}</T></View>
          </View>
          <Card style={{ gap: 0, paddingVertical: 4 }}>
            <Row k={s.network} v={result.network === 'mainnet' ? 'Stellar Mainnet' : 'Stellar Testnet'} />
            <Row k={s.from} v={result.source} mono />
            <View testID="payment-result-hash"><Row k={s.txHash} v={result.hash} mono /></View>
          </Card>
          <Action testID="payment-done" secondary icon="check" label={s.done} onPress={close} />
        </>}
      </ScrollView>
    </View>
  </Modal>;
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, minHeight: 56 },
  banner: { flexDirection: 'row', gap: 10, borderWidth: 1, borderRadius: tokens.radius.md, padding: 12 },
  seg: { flexDirection: 'row', borderWidth: 1, borderRadius: tokens.radius.md, padding: 4 },
  segItem: { flex: 1, minHeight: tokens.touch.min, alignItems: 'center', justifyContent: 'center', borderRadius: tokens.radius.sm },
  inputWrap: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: tokens.radius.md },
  input: { flex: 1, minHeight: tokens.touch.button, paddingHorizontal: tokens.space.lg },
  toggle: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  kv: { flexDirection: 'row', gap: 12, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth },
});
