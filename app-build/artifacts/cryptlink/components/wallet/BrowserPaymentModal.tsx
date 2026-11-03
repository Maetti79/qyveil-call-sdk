import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { tokens } from '@/constants/colors';
import { useLanguage } from '@/providers/LanguageProvider';
import { Action, AppText, Card, Notice } from '@/components/ui';
import { textStyles } from '@/constants/typography';
import { browserWallet, type BrowserPrepared, type BrowserPaymentResult } from '@/lib/wallet/browser-wallet';
import type { AssetCode, WalletNetwork } from '@/lib/wallet/stellar';
import { PinField, Row, netLabel, walletError, useWipeOnBackground } from './browser-wallet-ui';

export type PaymentPrefill = { destination?: string; asset?: AssetCode; amount?: string; memo?: string; locked?: boolean };
const ASSETS: AssetCode[] = ['XLM', 'USDC', 'EURC'];

/** Prepare → review → fresh app PIN → submit. Signing happens inside browserWallet. */
export function BrowserPaymentModal({ network, prefill, trustline, onClose, onResult }: {
  network: WalletNetwork; prefill?: PaymentPrefill; trustline?: 'USDC' | 'EURC';
  onClose: () => void; onResult?: (r: BrowserPaymentResult) => void;
}) {
  const c = useColors(); const { language } = useLanguage(); const en = language === 'en';
  const own = (() => { try { return browserWallet.wallet(network); } catch { return null; } })();
  const pending = (() => { try { return browserWallet.pending(network); } catch { return null; } })();
  const locked = !!prefill?.locked;
  const [dest, setDest] = useState(prefill?.destination ?? '');
  const [asset, setAsset] = useState<AssetCode>(prefill?.asset ?? 'XLM');
  const [amount, setAmount] = useState(prefill?.amount ?? '');
  const [memo, setMemo] = useState(prefill?.memo ?? '');
  const [activate, setActivate] = useState(false);
  const [prepared, setPrepared] = useState<BrowserPrepared | null>(null);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BrowserPaymentResult | null>(null);
  const close = () => { setPin(''); setPrepared(null); onClose(); };
  useWipeOnBackground(() => { setPin(''); setPrepared(null); });

  async function prepare() {
    if (!own || busy) return;
    setBusy(true); setError(null);
    try {
      const p = trustline ? await browserWallet.prepareTrustline(network, trustline)
        : await browserWallet.prepare({ network, source: own.address, destination: dest.trim(), asset, amount: amount.trim().replace(',', '.'),
          memo: memo.trim() ? { type: 'text', value: memo.trim() } : { type: 'none' }, activateDestination: asset === 'XLM' && activate });
      setPrepared(p);
    } catch (e) { setError(walletError(e, en)); } finally { setBusy(false); }
  }
  async function submit() {
    if (!prepared || busy || !pin) return;
    if (prepared.expiresAt * 1000 < Date.now()) { setPrepared(null); setPin(''); setError(walletError(Error('EXPIRED'), en)); return; }
    setBusy(true); setError(null);
    const p = pin; setPin('');
    try { const r = await browserWallet.submit(prepared.token, p); setResult(r); setPrepared(null); onResult?.(r); }
    catch (e) { setPrepared(null); setError(walletError(e, en)); } finally { setBusy(false); }
  }

  const title = trustline ? (en ? `Set up ${trustline} trustline` : `${trustline}-Trustline einrichten`) : (en ? 'Send' : 'Senden');
  const input = [st.input, { color: c.foreground, borderColor: c.border, backgroundColor: c.secondary }];
  return <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
    <ScrollView style={{ backgroundColor: c.background }} contentContainerStyle={{ padding: 22, gap: 14, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Feather name={trustline ? 'link' : 'arrow-up'} size={22} color={c.primary} />
        <AppText literal variant="title" style={{ flex: 1 }}>{title}</AppText>
        <Pressable accessibilityRole="button" accessibilityLabel={en ? 'Close' : 'Schließen'} onPress={close} hitSlop={10}><Feather name="x" size={24} color={c.mutedForeground} /></Pressable>
      </View>
      <View style={[st.net, { borderColor: network === 'mainnet' ? c.sendBorder : c.border }]}>
        <AppText literal testID="pay-network" style={{ fontWeight: '700', color: c.primary }}>{netLabel(network)}</AppText>
        <AppText literal variant="small" style={{ color: c.mutedForeground }}>{network === 'mainnet' ? (en ? 'Real value' : 'Echter Wert') : (en ? 'No real value' : 'Kein Geldwert')}</AppText>
      </View>

      {!own && <Notice error>{en ? 'No browser wallet on this network.' : 'Keine Browser-Wallet in diesem Netzwerk.'}</Notice>}
      {own && pending && !result && <Notice error>{en ? `Payment ${pending.hash.slice(0, 10)}… still pending. Resolve its status in Wallet before sending again.` : `Zahlung ${pending.hash.slice(0, 10)}… noch offen. Status zuerst in der Wallet klären.`}</Notice>}

      {result ? <Card tone={result.status === 'failed' ? undefined : 'send'} style={{ gap: 6 }}>
        <AppText literal testID="pay-result" variant="label" style={{ color: result.status === 'confirmed' ? c.primary : result.status === 'failed' ? c.destructive : c.foreground }}>
          {result.status === 'confirmed' ? (en ? 'Confirmed on ledger' : 'Im Ledger bestätigt') : result.status === 'pending' ? (en ? 'Pending – NOT confirmed' : 'Offen – NICHT bestätigt') : (en ? 'Failed' : 'Fehlgeschlagen')}</AppText>
        {result.status === 'pending' && <AppText literal variant="small" style={{ color: c.mutedForeground }}>{en ? 'Do not resend. Check status in Wallet.' : 'Nicht erneut senden. Status in der Wallet prüfen.'}</AppText>}
        {result.kind === 'payment' ? <Row k={en ? 'Amount' : 'Betrag'} v={`${result.amount} ${result.asset}`} /> : <Row k="Trustline" v={result.asset} />}
        <Row k={en ? 'To' : 'An'} v={result.destination} mono />
        <Row k="Hash" v={result.hash} mono />
        <Action label={en ? 'Done' : 'Fertig'} onPress={close} />
      </Card> : prepared ? <Card tone="send" style={{ gap: 8 }}>
        <AppText literal variant="label">{en ? 'Review' : 'Prüfen'}</AppText>
        <Row k={en ? 'Network' : 'Netz'} v={netLabel(prepared.network)} />
        {prepared.kind === 'payment' && <Row k={en ? 'Amount' : 'Betrag'} v={`${prepared.amount} ${prepared.asset}`} />}
        {prepared.kind === 'trustline' && <Row k="Trustline" v={prepared.asset} />}
        {prepared.issuer && <Row k={en ? 'Issuer' : 'Emittent'} v={prepared.issuer} mono />}
        <Row k={en ? 'From' : 'Von'} v={prepared.source} mono />
        {prepared.kind === 'payment' && <Row k={en ? 'To' : 'An'} v={prepared.destination} mono />}
        {!!prepared.memo && <Row k="Memo" v={prepared.memo} mono />}
        <Row k={en ? 'Fee' : 'Gebühr'} v={`${prepared.fee} XLM`} />
        {prepared.reserve && <Row k={en ? 'Additional reserve' : 'Zusätzliche Reserve'} v={`${prepared.reserve} XLM`} />}
        <Row k={en ? 'Valid until' : 'Gültig bis'} v={new Date(prepared.expiresAt * 1000).toLocaleTimeString(en ? 'en-GB' : 'de-DE')} />
        <PinField value={pin} onChange={setPin} en={en} testID="pay-pin" onSubmit={() => void submit()} />
        <Action testID="pay-submit" tone="send" icon="check" label={en ? 'Sign & send' : 'Signieren & senden'} busy={busy} disabled={!pin || !!pending} onPress={() => void submit()} />
        <Action secondary label={en ? 'Back' : 'Zurück'} disabled={busy} onPress={() => { setPrepared(null); setPin(''); }} />
      </Card> : own && <Card style={{ gap: 10 }}>
        {trustline ? <AppText literal variant="small" style={{ color: c.mutedForeground }}>{en ? 'Allows this account to hold the asset. Costs a reserve.' : 'Erlaubt dem Konto, das Asset zu halten. Bindet Reserve.'}</AppText> : <>
          <AppText literal variant="small" style={{ color: c.mutedForeground }}>{en ? 'Recipient' : 'Empfänger'}</AppText>
          <TextInput testID="pay-destination" value={dest} editable={!locked} onChangeText={v => setDest(v.replace(/\s/g, '').toUpperCase())} maxLength={56}
            autoCapitalize="characters" autoCorrect={false} placeholder="G…" placeholderTextColor={c.mutedForeground} style={[input, textStyles.small, { fontFamily: textStyles.label.fontFamily }]} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {ASSETS.map(a => <View key={a} style={{ flex: 1 }}><Action label={a} secondary={asset !== a} disabled={locked && asset !== a} onPress={() => !locked && setAsset(a)} /></View>)}
          </View>
          <AppText literal variant="small" style={{ color: c.mutedForeground }}>{en ? 'Amount' : 'Betrag'}</AppText>
          <TextInput testID="pay-amount" value={amount} editable={!locked} onChangeText={v => setAmount(v.replace(/[^\d.,]/g, ''))} keyboardType="decimal-pad"
            placeholder="0.00" placeholderTextColor={c.mutedForeground} style={[input, textStyles.body]} />
          <AppText literal variant="small" style={{ color: c.mutedForeground }}>Memo</AppText>
          <TextInput testID="pay-memo" value={memo} editable={!locked} onChangeText={v => setMemo(v.slice(0, 28))} maxLength={28} autoCorrect={false}
            placeholder={en ? 'optional, public' : 'optional, öffentlich'} placeholderTextColor={c.mutedForeground} style={input} />
          {asset === 'XLM' && !locked && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <AppText literal variant="small" style={{ flex: 1 }}>{en ? 'Activate new recipient account' : 'Neues Empfängerkonto aktivieren'}</AppText>
            <Switch value={activate} onValueChange={setActivate} trackColor={{ true: c.primary, false: c.secondary }} />
          </View>}
        </>}
        <Action testID="pay-prepare" tone="send" icon="eye" label={en ? 'Review' : 'Prüfen'} busy={busy} disabled={!!pending || (!trustline && (!dest || !amount))} onPress={() => void prepare()} />
      </Card>}
      {error && <Notice error>{error}</Notice>}
      <AppText literal variant="small" style={{ color: c.mutedForeground }}>{en ? 'Public on-chain. Not post-quantum. Browser keys are development-grade, not secure custody.' : 'Öffentlich auf der Chain. Nicht postquanten-sicher. Browser-Schlüssel sind Entwicklungsstufe, keine sichere Verwahrung.'}</AppText>
    </ScrollView>
  </Modal>;
}

const st = StyleSheet.create({
  input: { borderWidth: 1, borderRadius: tokens.radius.md, minHeight: 52, paddingHorizontal: 14 },
  net: { borderWidth: 1, borderRadius: tokens.radius.md, padding: 12, gap: 2 },
});
