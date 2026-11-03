import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, Share, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import QRCode from 'react-native-qrcode-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { tokens } from '@/constants/colors';
import { useLanguage } from '@/providers/LanguageProvider';
import { Action, AppText, Card, IconAction, Notice } from '@/components/ui';
import { publicAccount, receiveURI, type AssetCode, type WalletNetwork } from '@/lib/wallet/stellar';

type Balance = { code: string; state: string };
export type ReceiveAccount = { address: string; network: WalletNetwork; activated: boolean | null; balances: Balance[] };
const CODES: AssetCode[] = ['XLM', 'USDC', 'EURC'];

const copy = {
  de: { title: 'Empfangen', close: 'Schließen', unusable: 'Für dieses Asset nicht empfangsbereit (Trustline fehlt, gesperrt oder Limit erreicht).',
    activate: 'Konto nicht aktiviert: Die erste XLM-Zahlung muss die Mindestreserve abdecken.',
    copy: 'Adresse kopieren', copied: 'Adresse kopiert', share: 'Teilen', failed: 'Aktion nicht abgeschlossen. Erneut versuchen.' },
  en: { title: 'Receive', close: 'Close', unusable: 'Not ready to receive this asset (missing trustline, unauthorized or limit reached).',
    activate: 'Account not activated: the first XLM payment must cover the minimum reserve.',
    copy: 'Copy address', copied: 'Address copied', share: 'Share', failed: 'Action did not complete. Try again.' },
};

export function ReceiveModal({ account, onClose }: { account: ReceiveAccount | null; onClose: () => void }) {
  const c = useColors(); const insets = useSafeAreaInsets();
  const { language } = useLanguage(); const s = copy[language === 'en' ? 'en' : 'de'];
  const [code, setCode] = useState<AssetCode>('XLM');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!account) return null;
  const net = account.network === 'mainnet' ? 'Stellar Mainnet' : 'Stellar Testnet';
  const usable = (k: AssetCode) => k === 'XLM' ? true : account.balances.find(b => b.code === k)?.state === 'ready';
  const ok = usable(code);
  let uri: string | null = null;
  try { uri = ok ? receiveURI(account.network, account.address, code) : null; } catch { uri = null; }
  const T = (p: React.ComponentProps<typeof AppText>) => <AppText literal {...p} />;
  async function action(share: boolean) {
    if (busy || !account || !uri) return;
    setBusy(true); setFailed(false);
    try {
      if (share) await Share.share({ message: `${uri}\n${net} · ${code}` });
      else { await Clipboard.setStringAsync(account.address); setCopied(true); }
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }

  return <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
    <View style={{ flex: 1, backgroundColor: c.background, paddingTop: 8 }}>
      <View style={st.head}>
        <T variant="label" accessibilityRole="header" style={{ flex: 1, color: c.primary }}>{s.title} · {net}</T>
        <IconAction icon="x" label={s.close} onPress={onClose} />
      </View>
      <ScrollView contentContainerStyle={{ padding: 18, gap: 16, paddingBottom: insets.bottom + 34 }}>
        <View style={[st.seg, { borderColor: c.border, backgroundColor: c.card }]} accessibilityRole="tablist">
          {CODES.map(k => { const on = k === code; return <Pressable key={k} accessibilityRole="tab" accessibilityState={{ selected: on }}
            disabled={busy} onPress={() => { setCode(k); setCopied(false); setFailed(false); }} style={[st.segItem, on && { backgroundColor: c.receive }]}>
            <T style={{ fontWeight: '600', color: on ? c.receiveForeground : usable(k) ? c.foreground : c.mutedForeground }}>{k}</T>
          </Pressable>; })}
        </View>
        {uri ? <Card tone="receive" style={{ alignItems: 'center' }}>
          <View style={[st.qr, { backgroundColor: c.qrBackground }]}><QRCode value={publicAccount(account.address)} size={188} ecl="M" color={c.qrForeground} backgroundColor={c.qrBackground} /></View>
          <T testID="wallet-receive-address" variant="small" selectable numberOfLines={2} adjustsFontSizeToFit
            accessibilityLabel={account.address}
            style={{ color: c.foreground, textAlign: 'center', fontFamily: 'Menlo', width: '100%' }}>
            {account.address.slice(0, 28)}{'\n'}{account.address.slice(28)}
          </T>
        </Card> : <Notice error>{s.unusable}</Notice>}
        {uri && code === 'XLM' && account.activated === false && <Notice>{s.activate}</Notice>}
        {uri && <View style={{ gap: 10 }}>
          <Action tone="receive" icon={copied ? 'check' : 'copy'} label={copied ? s.copied : s.copy} testID="wallet-copy-address"
            disabled={busy} onPress={() => void action(false)} />
          <Action tone="receive" secondary icon="share" label={s.share} testID="wallet-share-address"
            disabled={busy} onPress={() => void action(true)} />
        </View>}
        {failed && <Notice error>{s.failed}</Notice>}
      </ScrollView>
    </View>
  </Modal>;
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, minHeight: 56 },
  seg: { flexDirection: 'row', borderWidth: 1, borderRadius: tokens.radius.md, padding: 4 },
  segItem: { flex: 1, minHeight: tokens.touch.min, alignItems: 'center', justifyContent: 'center', borderRadius: tokens.radius.sm },
  qr: { padding: 12, borderRadius: tokens.radius.md },
});
