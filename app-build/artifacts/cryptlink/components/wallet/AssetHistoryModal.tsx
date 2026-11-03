import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Modal, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useLanguage } from '@/providers/LanguageProvider';
import { Action, AppText, Card, IconAction, Notice } from '@/components/ui';
import { tokens } from '@/constants/colors';
import { fetchHistoryPage, type WalletTransfer } from '@/lib/wallet/history';
import type { AssetCode, WalletNetwork } from '@/lib/wallet/stellar';
import { netLabel, short, walletError } from './browser-wallet-ui';

export function AssetHistoryModal({ network, address, asset, onClose }: {
  network: WalletNetwork; address: string; asset: AssetCode; onClose: () => void;
}) {
  const c = useColors(), insets = useSafeAreaInsets();
  const { language } = useLanguage(), en = language === 'en';
  const [rows, setRows] = useState<WalletTransfer[]>([]);
  const [busy, setBusy] = useState(false), [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null), [expanded, setExpanded] = useState<string | null>(null);
  const cursor = useRef<string | null>(null), request = useRef<AbortController | null>(null);
  const retryReset = useRef(true);
  const epoch = useRef(0), close = useRef(onClose); close.current = onClose;
  const load = useCallback(async (reset: boolean) => {
    if (!reset && (request.current || cursor.current === null)) return;
    retryReset.current = reset;
    request.current?.abort();
    const controller = new AbortController(), generation = ++epoch.current;
    request.current = controller; setBusy(true); setError(null);
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const page = await fetchHistoryPage(network, address, asset, controller.signal, reset ? null : cursor.current);
      if (epoch.current !== generation || controller.signal.aborted || AppState.currentState !== 'active') return;
      cursor.current = page.cursor; setMore(page.cursor !== null);
      setRows(old => {
        const unique = new Map((reset ? [] : old).map(r => [r.id, r]));
        for (const row of page.transfers) unique.set(row.id, row);
        return [...unique.values()];
      });
    } catch (e) {
      if (epoch.current === generation) setError(walletError(controller.signal.aborted ? Error('NETWORK') : e, en));
    } finally {
      clearTimeout(timeout);
      if (epoch.current === generation) { request.current = null; setBusy(false); }
    }
  }, [network, address, asset, en]);
  useEffect(() => {
    cursor.current = null; setRows([]); setMore(false); setExpanded(null);
    void load(true);
    const hide = () => { epoch.current++; request.current?.abort(); setRows([]); close.current(); };
    const sub = AppState.addEventListener('change', state => { if (state !== 'active') hide(); });
    const hidden = () => { if (typeof document !== 'undefined' && document.hidden) hide(); };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', hidden);
    return () => {
      epoch.current++; request.current?.abort(); request.current = null; sub.remove();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', hidden);
    };
  }, [load]);
  return <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
    <View style={{ flex: 1, backgroundColor: c.background, paddingTop: tokens.space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, gap: 12 }}>
        <AppText literal variant="label" accessibilityRole="header" style={{ flex: 1, color: c.primary }}>
          {asset} · {en ? 'Transactions' : 'Transaktionen'}
        </AppText>
        <IconAction icon="x" label={en ? 'Close' : 'Schließen'} onPress={onClose} />
      </View>
      <ScrollView testID="wallet-asset-history" contentContainerStyle={{ padding: 18, gap: 12, paddingBottom: insets.bottom + 34 }}
        refreshControl={<RefreshControl refreshing={busy} onRefresh={() => void load(true)} tintColor={c.primary} colors={[c.primary]} />}>
        <AppText literal variant="small" style={{ color: c.mutedForeground }}>{netLabel(network)}</AppText>
        <AppText literal variant="small" style={{ color: c.mutedForeground }}>
          {en ? 'Transfers · newest first · excludes network fees' : 'Übertragungen · neueste zuerst · ohne Netzwerkgebühren'}
        </AppText>
        {error && <Notice error>{error}</Notice>}
        {!busy && !error && rows.length === 0 && <Notice>{more
          ? (en ? `No ${asset} transfers in this batch. Load older transfers below.` : `Keine ${asset}-Übertragungen in diesem Abschnitt. Ältere unten laden.`)
          : (en ? `No ${asset} transfers yet.` : `Noch keine ${asset}-Übertragungen.`)}</Notice>}
        {busy && rows.length === 0 && <ActivityIndicator color={c.primary} accessibilityLabel={en ? 'Loading transactions' : 'Transaktionen laden'} />}
        {rows.map(row => {
          const incoming = row.direction === 'incoming', self = row.direction === 'self';
          const color = self ? c.mutedForeground : incoming ? c.receive : c.primary;
          const label = self ? (en ? 'Own account' : 'Eigenes Konto') : incoming ? (en ? 'Received' : 'Empfangen') : (en ? 'Sent' : 'Gesendet');
          const open = expanded === row.id;
          return <Card key={row.id} tone={incoming ? 'receive' : 'send'} style={{ gap: 10 }}>
            <Pressable testID={`wallet-history-${row.id}`} accessibilityRole="button" accessibilityState={{ expanded: open }}
              accessibilityLabel={`${label}, ${row.amount} ${asset}`} onPress={() => setExpanded(open ? null : row.id)}
              style={{ minHeight: tokens.touch.button, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Feather name={self ? 'repeat' : incoming ? 'arrow-down-left' : 'arrow-up-right'} size={tokens.icon.sm} color={color} />
              <View style={{ flex: 1 }}>
                <AppText literal variant="label" style={{ color }}>{self ? '' : incoming ? '+' : '−'}{row.amount} {asset}</AppText>
                <AppText literal variant="small" style={{ color: c.mutedForeground }}>{label} · {short(row.counterparty)}</AppText>
                <AppText literal variant="small" style={{ color: c.mutedForeground }}>
                  {new Date(row.createdAt).toLocaleString(en ? 'en-GB' : 'de-DE')}
                </AppText>
              </View>
              <Feather name={open ? 'chevron-up' : 'chevron-down'} size={tokens.icon.sm} color={c.mutedForeground} />
            </Pressable>
            {open && <>
              <AppText literal selectable variant="small">{row.counterparty}</AppText>
              <AppText literal selectable variant="small" style={{ color: c.mutedForeground }}>Hash: {row.hash}</AppText>
            </>}
          </Card>;
        })}
        {error ? <Action secondary icon="rotate-ccw" label={en ? 'Try again' : 'Erneut versuchen'} busy={busy}
          onPress={() => void load(retryReset.current)} />
          : more && <Action secondary label={en ? 'Load older transfers' : 'Ältere Übertragungen laden'} busy={busy} onPress={() => void load(false)} />}
      </ScrollView>
    </View>
  </Modal>;
}
