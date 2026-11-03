import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { AppState, StyleSheet, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useLanguage } from '@/providers/LanguageProvider';
import { Action, AppText, Card, Notice } from '@/components/ui';
import { openNativeWallet, walletCustodyAvailable, walletNetworkAvailable } from '@/lib/wallet/native-security';
import type { WalletNetwork } from '@/lib/wallet/stellar';

type Mode = 'create' | 'address' | 'backup' | 'restore' | 'delete';
const CODES = ['WALLET_REJECTED', 'WALLET_EXISTS', 'WALLET_NOT_FOUND', 'WALLET_CAPTURE_REQUIRED', 'WALLET_CANCELLED', 'NATIVE_REQUIRED', 'WALLET_RECOVERY_UNAVAILABLE', 'WALLET_RECOVERY_MISMATCH'] as const;

const copy = {
  de: {
    title: 'iPhone-Wallet', badge: 'Schlüssel bleiben auf diesem iPhone',
    lead: 'Schlüssel bleiben im nativen iPhone-Dialog. Qyveil erhält nur die öffentliche G-Adresse.',
    create: 'Wallet erstellen', open: 'Gespeicherte Wallet öffnen', backup: 'Wiederherstellungsphrase zeigen', restore: 'Wallet wiederherstellen', del: 'Wallet von diesem iPhone löschen', deleted: 'Wallet von diesem iPhone gelöscht. Nur mit Wiederherstellungsphrase wiederherstellbar.',
    unavailable: 'Nicht verfügbar. Dafür ist ein neuer iPhone-Build erforderlich.',
    mainnet: 'Mainnet benötigt einen neuen iPhone-Build.',
    ok: 'Öffentliche Wallet-Adresse übernommen.',
    errors: { WALLET_REJECTED: 'Vom iPhone abgelehnt.', WALLET_EXISTS: 'Es gibt bereits eine Wallet.', WALLET_NOT_FOUND: 'Keine gespeicherte Wallet gefunden.',
      WALLET_CAPTURE_REQUIRED: 'Zuerst Bildschirmschutz in den Einstellungen aktivieren.', WALLET_CANCELLED: 'Abgebrochen.',
      NATIVE_REQUIRED: 'Neuer iPhone-Build erforderlich.',
      WALLET_RECOVERY_UNAVAILABLE: 'Für diese ältere Wallet fehlen Wiederherstellungsdaten. Zuerst mit dem bisherigen App-Zugang öffnen.',
      WALLET_RECOVERY_MISMATCH: 'Die Wörter gehören zu einer anderen Wallet. Die gespeicherte Wallet bleibt unverändert.', OTHER: 'Aktion fehlgeschlagen.' } as Record<string, string>,
  },
  en: {
    title: 'iPhone wallet', badge: 'Keys stay on this iPhone',
    lead: 'Keys stay inside the native iPhone dialog. Qyveil only receives the public G address.',
    create: 'Create wallet', open: 'Open saved wallet', backup: 'Show recovery phrase', restore: 'Restore wallet', del: 'Delete wallet from this iPhone', deleted: 'Wallet deleted from this iPhone. Only recoverable with the recovery phrase.',
    unavailable: 'Not available. A new iPhone build is required.',
    mainnet: 'Mainnet requires a new iPhone build.',
    ok: 'Public wallet address loaded.',
    errors: { WALLET_REJECTED: 'Rejected by the iPhone.', WALLET_EXISTS: 'A wallet already exists.', WALLET_NOT_FOUND: 'No saved wallet found.',
      WALLET_CAPTURE_REQUIRED: 'Enable screen protection in Settings first.', WALLET_CANCELLED: 'Cancelled.',
      NATIVE_REQUIRED: 'A new iPhone build is required.',
      WALLET_RECOVERY_UNAVAILABLE: 'This older wallet lacks recovery data. Open it with its original app access first.',
      WALLET_RECOVERY_MISMATCH: 'These words belong to a different wallet. The saved wallet remains unchanged.', OTHER: 'Action failed.' } as Record<string, string>,
  },
};

const isG = (a: unknown): a is string => typeof a === 'string' && /^G[A-Z2-7]{55}$/.test(a);

export function NativeWalletActions({ network, onAddress, onDeleted, onMissing, compact = false, management = false }: {
  network: WalletNetwork; onAddress: (address: string) => void; onDeleted?: () => void; onMissing?: () => void; compact?: boolean; management?: boolean;
}) {
  const c = useColors();
  const { language } = useLanguage(); const en = language === 'en'; const s = copy[en ? 'en' : 'de'];
  const available = walletCustodyAvailable();
  const [busy, setBusy] = useState<Mode | null>(null);
  const [msg, setMsg] = useState<{ error: boolean; text: string } | null>(null);
  const [exists, setExists] = useState<boolean | null>(null);
  const gen = useRef(0);
  const cb = useRef(onAddress); cb.current = onAddress;
  const delCb = useRef(onDeleted); delCb.current = onDeleted;
  const missingCb = useRef(onMissing); missingCb.current = onMissing;

  // Any network switch, unmount or backgrounding invalidates a pending native presentation.
  useEffect(() => {
    gen.current++; setBusy(null); setMsg(null); setExists(null);
    const sub = AppState.addEventListener('change', st => { if (st !== 'active') { gen.current++; setBusy(null); } });
    return () => { gen.current++; sub.remove(); };
  }, [network]);

  const run = async (mode: Mode, silent = false) => {
    if (busy || !walletNetworkAvailable(network) || AppState.currentState !== 'active') return;
    const g = ++gen.current; setBusy(mode); setMsg(null);
    try {
      const address = await openNativeWallet(mode, network, en);
      if (g !== gen.current) return;
      if (mode === 'delete') { setExists(false); delCb.current?.(); setMsg({ error: false, text: s.deleted }); return; }
      if (!isG(address)) throw Error('WALLET_REJECTED');
      setExists(true);
      cb.current(address);
      if (!silent) setMsg({ error: false, text: s.ok });
    } catch (e) {
      if (g !== gen.current) return;
      const code = e instanceof Error && (CODES as readonly string[]).includes(e.message) ? e.message : 'OTHER';
      if (mode === 'address' && code === 'WALLET_NOT_FOUND') { setExists(false); missingCb.current?.(); }
      if (silent) return;
      setMsg({ error: code !== 'WALLET_CANCELLED', text: s.errors[code] });
    } finally { if (g === gen.current) setBusy(null); }
  };
  // Login has already proved ownership and cached only the public G address.
  // Read that address on opening the screen; never open a native PIN dialog.
  useFocusEffect(useCallback(() => {
    if (walletNetworkAvailable(network) && available && AppState.currentState === 'active') void run('address', true);
    return () => { gen.current++; setBusy(null); };
  }, [network, available]));

  const T = (p: React.ComponentProps<typeof AppText>) => <AppText literal {...p} />;
  const blocked = !available ? s.unavailable : !walletNetworkAvailable(network) ? s.mainnet : null;
  const dis = !!blocked || !!busy;
  if (!blocked && !management && exists === true) return null;

  return <Card style={{ gap: 10 }}>
    <View testID="native-wallet-section" style={st.head}>
      <Feather name="lock" size={15} color={c.primary} />
      <T style={{ fontWeight: '600', flex: 1 }} accessibilityRole="header">{s.title}</T>
    </View>
    <View style={[st.badge, { borderColor: c.border }]}>
      <T testID="native-wallet-scope" variant="small" style={{ color: c.mutedForeground }}>{s.badge}</T>
    </View>
    {!compact && <T variant="small" style={{ color: c.mutedForeground }}>{s.lead}</T>}
    {blocked && <Notice><T testID="native-wallet-unavailable" variant="small">{blocked}</T></Notice>}
    {!blocked && !management && <>
      <Action testID="native-wallet-create" icon="plus" label={s.create} busy={busy === 'create'} disabled={dis} onPress={() => void run('create')} />
      <Action testID="native-wallet-restore" secondary icon="rotate-ccw" label={s.restore} busy={busy === 'restore'} disabled={dis} onPress={() => void run('restore')} />
    </>}
    {!blocked && management && exists === true && <>
      <Action testID="native-wallet-backup" secondary icon="shield" label={s.backup} busy={busy === 'backup'} disabled={dis} onPress={() => void run('backup')} />
      <Action testID="native-wallet-delete" secondary danger icon="trash-2" label={s.del} busy={busy === 'delete'} disabled={dis} onPress={() => void run('delete')} />
    </>}
    {!blocked && management && exists === false && <Notice>{en ? 'No wallet on this network.' : 'Keine Wallet in diesem Netzwerk.'}</Notice>}
    {msg && <Notice error={msg.error}><T testID="native-wallet-message" variant="small">{msg.text}</T></Notice>}
  </Card>;
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  badge: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
});
