import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { tokens } from '@/constants/colors';
import { useLanguage } from '@/providers/LanguageProvider';
import { useStellarAccount } from '@/hooks/useStellarAccount';
import { Action, AppText, Card, Notice, Screen } from '@/components/ui';
import { ReceiveModal } from '@/components/wallet/ReceiveModal';
import { PaymentModal } from '@/components/wallet/PaymentModal';
import { NativeWalletActions } from '@/components/wallet/NativeWalletActions';
import { BrowserWalletPanel } from '@/components/wallet/BrowserWalletPanel';
import { WalletScrollView } from '@/components/wallet/WalletScrollView';
import { WalletNavigation } from '@/components/wallet/WalletNavigation';
import { AssetHistoryModal } from '@/components/wallet/AssetHistoryModal';
import type { AssetCode } from '@/lib/wallet/stellar';
import { executeNativeWalletPayment, walletPaymentAvailable, type NativeWalletPaymentResult } from '@/lib/wallet/native-security';

const NAMES: Record<string, string> = { XLM: 'Stellar Lumens', USDC: 'USD Coin', EURC: 'Euro Coin' };
const ICONS: Record<string, React.ComponentProps<typeof Feather>['name']> = { XLM: 'star', USDC: 'dollar-sign', EURC: 'circle' };

const copy = {
  de: {
    readOnly: 'Nur ansehen', title: 'Wallet',
    lead: 'Wallet auf diesem iPhone erstellen, wiederherstellen oder öffnen.',
    trust: (a: string) => `${a}-Trustline einrichten`, trustBody: 'Bestätigung und App-PIN im nativen iPhone-Dialog.',
    trustOk: 'Trustline bestätigt. Konto über „Aktualisieren“ neu abfragen.', trustPending: 'Status ungewiss – nicht erneut einrichten. Später aktualisieren und Hash prüfen.',
    trustFailed: 'Trustline fehlgeschlagen. Konto aktualisieren, bevor du es erneut versuchst.', trustErr: 'Trustline nicht eingerichtet.',
    trustUpdate: 'Trustline-Einrichtung benötigt einen neuen iPhone-Build.', hash: 'Hash',
    placeholder: 'G… öffentliche Adresse (56 Zeichen)', clear: 'Eingabe löschen',
    never: 'Niemals Seed, Secret-Key (S…) oder Wortliste eingeben.',
    query: 'Konto abfragen', refresh: 'Aktualisieren', disconnect: 'Ansicht schließen', receive: 'Empfangen', pay: 'Zahlung prüfen',
    unverified: 'Besitz dieser Adresse ist nicht bestätigt.',
    notActivated: 'Nicht aktiviert – benötigt eine erste XLM-Zahlung.',
    total: 'Gesamt', available: 'verfügbar vor Gebühren', reserve: 'Mindestreserve', ledger: 'Ledger', updated: 'Aktualisiert',
    stale: 'Aktualisierung fehlgeschlagen – angezeigte Daten können veraltet sein.',
    states: { 'missing-trustline': 'Keine Trustline', unauthorized: 'Nicht autorisiert', 'limit-reached': 'Limit erreicht', unavailable: 'Nicht verfügbar' } as Record<string, string>,
    errors: { INVALID_ADDRESS: 'Keine gültige öffentliche Stellar-Adresse (G…).', NETWORK: 'Horizon nicht erreichbar.', WRONG_NETWORK: 'Antwort passt nicht zum gewählten Netzwerk.', INVALID_RESPONSE: 'Ungültige Antwort von Horizon.',
      NATIVE_REQUIRED: 'Für den Wallet-Zugriff ist ein neuer iPhone-Build erforderlich. Im Browser ist nur die öffentliche Kontoansicht verfügbar.',
      WALLET_LOCKED: 'Wallet-Zugriff gesperrt. App mit der normalen App-PIN erneut entsperren.' } as Record<string, string>,
  },
  en: {
    readOnly: 'Read-only', title: 'Wallet',
    lead: 'Create, restore or open a wallet on this iPhone.',
    trust: (a: string) => `Set up ${a} trustline`, trustBody: 'Confirmation and app PIN in the native iPhone dialog.',
    trustOk: 'Trustline confirmed. Re-query the account with “Refresh”.', trustPending: 'Status uncertain – do not set up again. Refresh later and check the hash.',
    trustFailed: 'Trustline failed. Refresh the account before trying again.', trustErr: 'Trustline not set up.',
    trustUpdate: 'Trustline setup requires a new iPhone build.', hash: 'Hash',
    placeholder: 'G… public address (56 characters)', clear: 'Clear input',
    never: 'Never enter a seed, secret key (S…) or recovery phrase.',
    query: 'Query account', refresh: 'Refresh', disconnect: 'Close view', receive: 'Receive', pay: 'Prepare payment',
    unverified: 'Ownership of this address is not verified.',
    notActivated: 'Not activated – needs a first XLM payment.',
    total: 'Total', available: 'available before fees', reserve: 'Minimum reserve', ledger: 'Ledger', updated: 'Updated',
    stale: 'Refresh failed – shown data may be stale.',
    states: { 'missing-trustline': 'No trustline', unauthorized: 'Not authorized', 'limit-reached': 'Limit reached', unavailable: 'Unavailable' } as Record<string, string>,
    errors: { INVALID_ADDRESS: 'Not a valid public Stellar address (G…).', NETWORK: 'Horizon unreachable.', WRONG_NETWORK: 'Response does not match the selected network.', INVALID_RESPONSE: 'Invalid response from Horizon.',
      NATIVE_REQUIRED: 'Wallet access requires a new iPhone build. The browser only supports public account viewing.',
      WALLET_LOCKED: 'Wallet access is locked. Unlock the app again with your normal app PIN.' } as Record<string, string>,
  },
};

export function WalletHome() {
  const c = useColors(); const insets = useSafeAreaInsets();
  const { language } = useLanguage(); const en = language === 'en'; const s = copy[en ? 'en' : 'de'];
  const w = useStellarAccount();
  const { account } = w;
  const [receiveFor, setReceiveFor] = useState<string | null>(null);
  const key = account ? `${account.network}:${account.address}` : null;
  const [payFor, setPayFor] = useState<string | null>(null);
  const [history, setHistory] = useState<{ key: string; asset: AssetCode } | null>(null);
  useEffect(() => { setHistory(null); }, [key]);
  useEffect(() => { if (receiveFor && receiveFor !== key) setReceiveFor(null); if (payFor && payFor !== key) setPayFor(null); }, [receiveFor, payFor, key]);
  const bottomPad = (Platform.OS === 'web' ? 84 : insets.bottom + 64) + 24;
  const time = w.updatedAt ? new Date(w.updatedAt).toLocaleTimeString(en ? 'en-GB' : 'de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : null;
  const T = (p: React.ComponentProps<typeof AppText>) => <AppText literal {...p} />;
  const [trustBusy, setTrustBusy] = useState<'USDC' | 'EURC' | null>(null);
  const [trustRes, setTrustRes] = useState<{ code: string; result?: NativeWalletPaymentResult } | null>(null);
  const trustKey = useRef(key); trustKey.current = key;
  useEffect(() => { setTrustRes(null); }, [key]);
  const canTrust = !!account && account.activated && walletPaymentAvailable(account.network);
  const missing = account ? account.balances.filter(b => (b.code === 'USDC' || b.code === 'EURC') && b.state === 'missing-trustline').map(b => b.code as 'USDC' | 'EURC') : [];
  const setupTrust = async (asset: 'USDC' | 'EURC') => {
    if (!account || !canTrust || trustBusy) return;
    const k = key; setTrustBusy(asset); setTrustRes(null);
    try {
      const result = await executeNativeWalletPayment({ action: 'trustline', network: account.network, source: account.address, asset }, en);
      if (trustKey.current === k) setTrustRes({ code: asset, result });
    } catch { if (trustKey.current === k) setTrustRes({ code: asset }); }
    finally { setTrustBusy(null); }
  };
  const [syncRequest, setSyncRequest] = useState(0);
  const [browserReady, setBrowserReady] = useState(false);
  const [browserSyncing, setBrowserSyncing] = useState(false);
  const [nativeRefreshing, setNativeRefreshing] = useState(false);
  const [nativeAddressToOpen, setNativeAddressToOpen] = useState<string | null>(null);
  useEffect(() => { if (Platform.OS !== 'web' && !w.consent) w.setConsent(true); }, [w.consent, w.setConsent]);
  useEffect(() => {
    if (nativeAddressToOpen && w.consent && w.draft === nativeAddressToOpen) {
      setNativeAddressToOpen(null);
      void w.connect().catch(() => undefined);
    }
  }, [nativeAddressToOpen, w.consent, w.draft]);
  const onRefresh = () => {
    if (Platform.OS === 'web') {
      if (!browserReady || browserSyncing) return;
      setBrowserSyncing(true); setSyncRequest(n => n + 1);
    } else if (account && w.consent && !w.loading && !nativeRefreshing) {
      setNativeRefreshing(true);
      void w.refresh().catch(() => undefined).finally(() => setNativeRefreshing(false));
    }
  };

  return <Screen title={s.title} literalTitle bottom={false} material>
    <WalletNavigation onManage={() => router.push('/wallet-manage')} />
    <WalletScrollView bottomPad={bottomPad} refreshing={Platform.OS === 'web' ? browserSyncing : w.loading || nativeRefreshing}
      enabled={Platform.OS === 'web' ? browserReady : !!account && w.consent} onRefresh={onRefresh}>
      {Platform.OS !== 'web' && <T variant="small" style={{ color: c.mutedForeground }}>{s.lead}</T>}

      {Platform.OS === 'web' ? <BrowserWalletPanel key={w.network} network={w.network} syncRequest={syncRequest} onReadyChange={setBrowserReady} onSyncingChange={setBrowserSyncing} /> : <NativeWalletActions network={w.network} compact={!!account}
        onMissing={() => { setReceiveFor(null); setPayFor(null); w.disconnect(); w.setDraft(''); }}
        onDeleted={() => { setReceiveFor(null); setPayFor(null); setNativeAddressToOpen(null); w.disconnect(); w.setDraft(''); }}
        onAddress={a => { if (account) { setReceiveFor(null); setPayFor(null); w.disconnect(); } w.setDraft(a); setNativeAddressToOpen(a); }} />}
      {Platform.OS !== 'web' && !account && w.error && <Notice error>{s.errors[w.error] ?? s.errors.INVALID_RESPONSE}</Notice>}

      {account && <>
        <Card tone="receive" style={{ gap: 6 }}>
          <T variant="small" accessibilityLabel={account.address} style={{ color: c.foreground, fontFamily: 'Menlo' }}>
            {account.address.slice(0, 6)}...{account.address.slice(-6)}
          </T>
          {!account.activated && <T variant="small" style={{ color: c.receive }}>{s.notActivated}</T>}
        </Card>
        {w.error && <Notice error>{s.stale} {s.errors[w.error] ?? ''}</Notice>}
        <Card style={{ gap: 0, paddingVertical: 6 }}>
          {account.balances.map((b, i) => {
            const label = b.state !== 'ready' ? s.states[b.state] : b.total === null ? s.states.unavailable : null;
            return <Pressable key={b.code} testID={`wallet-asset-${b.code}`} accessibilityRole="button"
              accessibilityLabel={`${b.code} ${en ? 'transaction history' : 'Transaktionsverlauf'}`}
              onPress={() => setHistory({ key: key!, asset: b.code })}
              style={[st.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }]}>
              <View style={[st.badge, { borderColor: c.receiveBorder }]}><Feather name={ICONS[b.code] ?? 'circle'} size={tokens.icon.sm} color={c.receive} /></View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <T numberOfLines={1} style={{ fontWeight: '600' }}>{NAMES[b.code] ?? b.code}</T>
                <T variant="small" numberOfLines={1} style={{ color: c.mutedForeground }}>{b.code}</T>
              </View>
              <View testID={`wallet-asset-balance-${b.code}`} style={st.balance}>
                {label ? <T variant="small" style={{ color: c.mutedForeground }}>{label}</T> : <>
                  <T numberOfLines={1} adjustsFontSizeToFit style={{ fontFamily: 'Menlo', fontWeight: '600' }}>{b.total}</T>
                  {b.available !== null && <T variant="small" style={{ color: c.mutedForeground, textAlign: 'right' }}>{b.available} {s.available}</T>}
                </>}
              </View>
              <Feather name="chevron-right" size={tokens.icon.sm} color={c.mutedForeground} />
            </Pressable>;
          })}
        </Card>
        <View style={{ gap: 4, paddingHorizontal: 4 }}>
          <T variant="small" style={{ color: c.mutedForeground }}>{s.reserve}: {account.reserve} XLM · {s.ledger} {account.ledger}</T>
          {time && <T variant="small" style={{ color: c.mutedForeground }}>{s.updated} {time}{w.error ? ' ⚠' : ''}</T>}
        </View>
        <Action testID="wallet-receive" tone="receive" icon="arrow-down" label={s.receive} onPress={() => setReceiveFor(key)} />
        {account.activated && missing.length > 0 && <Card style={{ gap: 10 }}>
          <T variant="small" style={{ color: c.mutedForeground }}>{canTrust ? s.trustBody : s.trustUpdate}</T>
          {missing.map(code => <Action key={code} testID={`wallet-trustline-${code}`} secondary icon="link" label={s.trust(code)}
            busy={trustBusy === code} disabled={!canTrust || !!trustBusy || (trustRes?.code === code && trustRes.result?.status === 'pending')} onPress={() => void setupTrust(code)} />)}
        </Card>}
        {trustRes && <Notice error={!trustRes.result || trustRes.result.status === 'failed'}>
          <T testID="wallet-trustline-result" variant="small">{trustRes.code}: {!trustRes.result ? s.trustErr : trustRes.result.status === 'confirmed' ? s.trustOk : trustRes.result.status === 'pending' ? s.trustPending : s.trustFailed}
            {trustRes.result ? `\n${s.hash}: ${trustRes.result.hash}` : ''}</T>
        </Notice>}
        {account.activated && <Action testID="wallet-prepare-payment" tone="send" icon="arrow-up" label={s.pay} disabled={!w.consent} onPress={() => setPayFor(key)} />}
      </>}

    </WalletScrollView>
    {account && account.activated && payFor !== null && payFor === key && <PaymentModal account={account} onClose={() => setPayFor(null)} />}
    {receiveFor !== null && receiveFor === key && <ReceiveModal account={account} onClose={() => setReceiveFor(null)} />}
    {account && history && history.key === key && <AssetHistoryModal key={`${key}:${history.asset}`}
      network={account.network} address={account.address} asset={history.asset} onClose={() => setHistory(null)} />}
  </Screen>;
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  // Equal flex basis: a long localized caption wraps inside its half instead of squeezing the asset label.
  balance: { flex: 1, minWidth: 0, alignItems: 'flex-end' },
  badge: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
});
