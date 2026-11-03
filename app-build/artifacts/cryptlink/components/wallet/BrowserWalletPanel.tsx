import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useFocusEffect } from 'expo-router';
import { browserSessionRevision, subscribeBrowserSession } from '@/lib/wallet/browser-session';
import { AppState, Modal, Pressable, StyleSheet, Switch, TextInput, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { tokens } from '@/constants/colors';
import { useLanguage } from '@/providers/LanguageProvider';
import { useAppLock } from '@/providers/AppLockProvider';
import { Action, AppText, Card, Notice } from '@/components/ui';
import { textStyles } from '@/constants/typography';
import { browserWallet, type BrowserBackup, type BrowserPaymentResult } from '@/lib/wallet/browser-wallet';
import { assetsFor, type AssetCode, type WalletNetwork } from '@/lib/wallet/stellar';
import type { AccountSnapshot } from '@/lib/wallet/horizon';
import { ReceiveModal } from './ReceiveModal';
import { AssetHistoryModal } from './AssetHistoryModal';
import { BrowserPaymentModal } from './BrowserPaymentModal';
import { PinField, Row, netLabel, short, walletError, useWipeOnBackground } from './browser-wallet-ui';
const ACTIVITY_STATUS = {
  de: { confirmed: 'Bestätigt', pending: 'Ausstehend', failed: 'Fehlgeschlagen' },
  en: { confirmed: 'Confirmed', pending: 'Pending', failed: 'Failed' },
};

type Mode = 'idle' | 'restore' | 'backup' | 'delete';
const safe = <T,>(f: () => T, d: T): T => { try { return f(); } catch { return d; } };

/** Remount per network (key={network}) so nothing sensitive crosses networks. */
export function BrowserWalletPanel({ network, syncRequest = 0, onReadyChange, onSyncingChange, view = 'home', onDeleted }: {
  network: WalletNetwork; syncRequest?: number; onReadyChange?: (ready: boolean) => void; onSyncingChange?: (syncing: boolean) => void;
  view?: 'home' | 'manage'; onDeleted?: () => void;
}) {
  useSyncExternalStore(subscribeBrowserSession, browserSessionRevision, browserSessionRevision);
  const c = useColors(); const { language } = useLanguage(); const en = language === 'en';
  const appLock = useAppLock();
  const [, setTick] = useState(0); const bump = useCallback(() => setTick(t => t + 1), []);
  const own = safe(() => browserWallet.wallet(network), null);
  const pending = own ? safe(() => browserWallet.pending(network), null) : null;
  const activity = own ? safe(() => browserWallet.activity(network), [] as BrowserPaymentResult[]) : [];
  const [mode, setMode] = useState<Mode>('idle');
  const [pin, setPin] = useState(''); const [recovery, setRecovery] = useState('');
  const [backup, setBackup] = useState<BrowserBackup | null>(null); const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState<string | null>(null); const [error, setError] = useState<string | null>(null);
  const [snap, setSnap] = useState<AccountSnapshot | null>(null);
  const [syncedAt, setSyncedAt] = useState<number | null>(null);
  const [receive, setReceive] = useState(false); const [pay, setPay] = useState(false);
  const [history, setHistory] = useState<{ address: string; asset: AssetCode } | null>(null);
  const [trust, setTrust] = useState<'USDC' | 'EURC' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const focused = useRef(false), focusEpoch = useRef(0);
  const wipe = useCallback(() => { focusEpoch.current++; setPin(''); setRecovery(''); setBackup(null); setAck(false); setMode('idle'); setBusy(null); setHistory(null); }, []);
  useWipeOnBackground(wipe);
  useFocusEffect(useCallback(() => {
    focused.current = true; focusEpoch.current++;
    return () => { focused.current = false; focusEpoch.current++; wipe(); setBusy(null); };
  }, [wipe]));

  const run = async (tag: string, f: (current: () => boolean) => Promise<void>) => {
    if (busy) return; setBusy(tag); setError(null); setNotice(null);
    const epoch = focusEpoch.current;
    const current = () => focused.current && focusEpoch.current === epoch && AppState.currentState === 'active';
    try { await f(current); } catch (e) { if (current()) setError(walletError(e, en)); }
    finally { if (current()) { setBusy(null); bump(); } }
  };
  useEffect(() => { onReadyChange?.(!!own?.backedUp); }, [own?.address, own?.backedUp, onReadyChange]);
  // Focus and explicit refresh only. No polling or Horizon query before backup.
  useFocusEffect(useCallback(() => {
    bump();
    const current = safe(() => browserWallet.wallet(network), null);
    if (view !== 'home' || !current?.backedUp || AppState.currentState !== 'active') { onSyncingChange?.(false); return; }
    let active = true;
    onSyncingChange?.(true);
    void browserWallet.sync(network).then(
      s => { if (active) { setSnap(s); setSyncedAt(Date.now()); } },
      e => { if (active) setError(walletError(e, en)); },
    ).finally(() => { if (active) onSyncingChange?.(false); });
    return () => { active = false; onSyncingChange?.(false); };
  }, [network, own?.address, own?.backedUp, syncRequest, en, onSyncingChange, view, bump]));
  const reconcile = () => run('rec', async () => {
    const r = await browserWallet.reconcile(network);
    setNotice(!r ? (en ? 'No pending payment.' : 'Keine offene Zahlung.') : r.status === 'pending' ? (en ? 'Still pending. Not confirmed.' : 'Weiter offen. Nicht bestätigt.')
      : r.status === 'confirmed' ? (en ? 'Confirmed on ledger.' : 'Im Ledger bestätigt.') : (en ? 'Failed. Network fees may apply.' : 'Fehlgeschlagen. Netzwerkgebühren können angefallen sein.'));
  });

  if (!safe(() => browserWallet.available(), false)) {
    const reason = safe(() => browserWallet.availabilityError(), 'BROWSER_STORAGE_UNAVAILABLE');
    return <Card style={{ gap: 12 }}>
      <Notice error>{reason === 'WALLET_LOCKED' ?
        (en ? 'Renew the wallet session after the app update.' : 'Wallet-Sitzung nach der App-Aktualisierung erneuern.') :
        (en ? 'This browser needs HTTPS, Web Crypto and Web Locks to use the wallet.' : 'Die Wallet benötigt HTTPS, Web Crypto und Web Locks in diesem Browser.')}</Notice>
      {reason === 'WALLET_LOCKED' && <Action icon="unlock" label={en ? 'Unlock app again' : 'App erneut entsperren'} onPress={appLock.lock} />}
    </Card>;
  }

  const pinBox = (label: string, icon: React.ComponentProps<typeof Feather>['name'], go: () => void, danger = false) => <>
    <PinField value={pin} onChange={setPin} en={en} onSubmit={go} />
    <Action testID={`wallet-browser-${mode}-go`} icon={icon} danger={danger} label={label} busy={!!busy} disabled={!pin} onPress={go} />
    <Action secondary label={en ? 'Cancel' : 'Abbrechen'} disabled={!!busy} onPress={wipe} />
  </>;

  // Backup reveal (fresh create or explicit backup)
  if (backup) return <Card tone="send" style={{ gap: 12 }}>
    <AppText literal variant="label">{backup.kind === 'mnemonic' ? (en ? 'Recovery phrase' : 'Wortliste') : (en ? 'Secret key' : 'Secret-Key')}</AppText>
    <Notice error>{en ? 'Write it down offline. Anyone with it controls the funds. Not copyable.' : 'Offline notieren. Wer sie hat, kontrolliert das Guthaben. Nicht kopierbar.'}</Notice>
    <View style={[st.secret, { borderColor: c.sendBorder, backgroundColor: c.secondary }]}>
      {backup.kind === 'mnemonic' ? <View style={st.words}>{backup.value.split(/\s+/).map((w, i) => <View key={i} style={[st.word, { borderColor: c.border }]}>
        <AppText literal variant="small" style={{ color: c.mutedForeground, width: 20 }}>{i + 1}</AppText><AppText literal selectable={false} style={{ fontFamily: 'Menlo' }}>{w}</AppText></View>)}</View>
        : <AppText literal variant="small" selectable={false} style={{ fontFamily: textStyles.label.fontFamily }}>{backup.value}</AppText>}
    </View>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <AppText literal style={{ flex: 1 }}>{en ? 'I wrote it down' : 'Ich habe es notiert'}</AppText>
      <Switch testID="wallet-backup-ack" value={ack} onValueChange={setAck} trackColor={{ true: c.primary, false: c.secondary }} />
    </View>
    <Action testID="wallet-backup-done" icon="check" label={en ? 'Done' : 'Fertig'} busy={!!busy} disabled={!ack}
      onPress={() => void run('ack', async () => { await browserWallet.confirmBackup(network); wipe(); })} />
  </Card>;

  if (view === 'manage' && !own) return <Notice>{en ? 'No wallet on this network.' : 'Keine Wallet in diesem Netzwerk.'}</Notice>;
  if (!own) return <View style={{ gap: 12 }}>
    <Card style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Feather name="credit-card" size={20} color={c.primary} />
        <AppText literal variant="label" style={{ flex: 1 }}>{en ? `No wallet on ${netLabel(network)}` : `Keine Wallet auf ${netLabel(network)}`}</AppText>
      </View>
    {mode === 'idle' && view === 'home' && <>
        <Action testID="wallet-browser-create" icon="plus" label={en ? 'Create wallet' : 'Wallet erstellen'} busy={!!busy}
          onPress={() => void run('create', async current => { const r = await browserWallet.create(network); if (current()) { setBackup(r.backup); setAck(false); } })} />
        <Action testID="wallet-browser-restore" secondary icon="rotate-ccw" label={en ? 'Restore' : 'Wiederherstellen'} onPress={() => setMode('restore')} />
      </>}
      {mode === 'restore' && <>
        <TextInput testID="wallet-recovery" value={recovery} onChangeText={setRecovery} multiline secureTextEntry={false} autoCapitalize="none" autoCorrect={false}
          autoComplete="off" spellCheck={false} importantForAutofill="no" placeholder={en ? '12/24 words or S… key' : '12/24 Wörter oder S…-Schlüssel'}
          placeholderTextColor={c.mutedForeground} style={[st.recovery, { color: c.foreground, borderColor: c.border, backgroundColor: c.secondary }]} />
        {pinBox(en ? 'Restore' : 'Wiederherstellen', 'rotate-ccw', () => void run('restore', async current => {
          const p = pin, r = recovery.trim(); setPin(''); setRecovery(''); await browserWallet.restore(network, r, p); if (current()) setMode('idle');
        }))}
      </>}
    </Card>
    {error && <Notice error>{error}</Notice>}
  </View>;

  const missing = snap?.activated ? snap.balances.filter(b => b.code !== 'XLM' && b.state === 'missing-trustline').map(b => b.code as 'USDC' | 'EURC') : [];
  const issuers = assetsFor(network);
  return <View style={{ gap: 12 }}>
    <Card tone="send" style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Feather name="key" size={15} color={c.primary} />
        <AppText literal variant="small" style={{ color: c.primary, fontWeight: '600', flex: 1 }}>{en ? 'Your browser wallet' : 'Deine Browser-Wallet'} · {netLabel(network)}</AppText>
      </View>
      <AppText literal testID="wallet-browser-address" variant="small" accessibilityLabel={own.address} style={{ fontFamily: 'Menlo' }}>
        {own.address.slice(0, 6)}...{own.address.slice(-6)}
      </AppText>
      {!own.backedUp && <AppText literal variant="small" style={{ color: c.destructive }}>{en ? 'Not backed up.' : 'Nicht gesichert.'}</AppText>}
    </Card>

    {mode === 'idle' && view === 'home' && <>

      {snap ? <Card style={{ gap: 0, paddingVertical: 6 }}>
        {!snap.activated && <AppText literal variant="small" style={{ color: c.receive, paddingVertical: 8 }}>{en ? `Not activated. Send at least ${snap.reserve} XLM to this address from another wallet.` : `Nicht aktiviert. Mindestens ${snap.reserve} XLM von einer anderen Wallet an diese Adresse senden.`}</AppText>}
        {snap.balances.map((b, i) => <Pressable key={b.code} testID={`wallet-asset-${b.code}`} accessibilityRole="button"
          accessibilityLabel={`${b.code} ${en ? 'transaction history' : 'Transaktionsverlauf'}`} disabled={snap.address !== own.address}
          onPress={() => setHistory({ address: snap.address, asset: b.code })}
          style={[st.bal, { minHeight: tokens.touch.button }, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }]}>
          <AppText literal style={{ fontWeight: '700', width: 56 }}>{b.code}</AppText>
          <AppText literal variant="small" style={{ flex: 1, color: c.mutedForeground }} numberOfLines={1}>{issuers.find(a => a.code === b.code)?.issuer ? short(issuers.find(a => a.code === b.code)!.issuer!) : 'native'}</AppText>
          <AppText literal style={{ fontFamily: 'Menlo', fontWeight: '600' }}>{b.state === 'ready' && b.total !== null ? b.total : b.state === 'missing-trustline' ? (en ? 'no trustline' : 'keine Trustline') : '—'}</AppText>
          <Feather name="chevron-right" size={tokens.icon.sm} color={c.mutedForeground} />
        </Pressable>)}
        <AppText literal variant="small" style={{ color: c.mutedForeground, paddingVertical: 6 }}>Ledger {snap.ledger}{syncedAt ? ` · ${new Date(syncedAt).toLocaleTimeString(en ? 'en-GB' : 'de-DE')}` : ''}</AppText>
      </Card> : <AppText literal variant="small" style={{ color: c.mutedForeground, paddingHorizontal: 4 }}>{en ? 'Balance unknown until queried.' : 'Guthaben unbekannt bis zur Abfrage.'}</AppText>}
      {snap && history?.address === own.address && snap.address === own.address &&
        <AssetHistoryModal key={`${network}:${own.address}:${history.asset}`} network={network}
          address={own.address} asset={history.asset} onClose={() => setHistory(null)} />}

      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}><Action testID="wallet-browser-receive" tone="receive" icon="arrow-down" label={en ? 'Receive' : 'Empfangen'} onPress={() => setReceive(true)} /></View>
        <View style={{ flex: 1 }}><Action testID="wallet-browser-send" icon="arrow-up" label={en ? 'Send' : 'Senden'} disabled={!!pending || (snap ? !snap.activated : false)} onPress={() => setPay(true)} /></View>
      </View>

      {missing.map(code => <Action key={code} testID={`wallet-browser-trust-${code}`} secondary icon="link" disabled={!!pending}
        label={en ? `Set up ${code} trustline` : `${code}-Trustline einrichten`} onPress={() => setTrust(code)} />)}

      {pending && <Card style={{ gap: 6, borderColor: c.destructive }}>
        <AppText literal variant="label" style={{ color: c.destructive }}>{en ? 'Pending – not confirmed' : 'Offen – nicht bestätigt'}</AppText>
        <Row k={en ? 'Amount' : 'Betrag'} v={`${pending.amount} ${pending.asset}`} />
        <Row k="Hash" v={pending.hash} mono />
        <Action testID="wallet-browser-reconcile" secondary icon="search" label={en ? 'Check status' : 'Status prüfen'} busy={busy === 'rec'} onPress={() => void reconcile()} />
      </Card>}
      {notice && <Notice>{notice}</Notice>}
      {error && <Notice error>{error}</Notice>}

      {activity.length > 0 && <Card style={{ gap: 0, paddingVertical: 6 }}>
        {activity.slice(0, 8).map((a, i) => <View key={a.hash + i} style={[st.bal, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }]}>
          <Feather name="arrow-up-right" size={16} color={c.primary} />
          <View style={{ flex: 1 }}>
            <AppText literal variant="small" style={{ fontFamily: 'Menlo' }}>{short(a.destination)}</AppText>
            <AppText literal variant="small" style={{ color: a.status === 'failed' ? c.destructive : c.mutedForeground }}>{ACTIVITY_STATUS[en ? 'en' : 'de'][a.status]} · {new Date(a.createdAt).toLocaleString(en ? 'en-GB' : 'de-DE')}</AppText>
          </View>
          <AppText literal style={{ fontFamily: 'Menlo', color: c.primary }}>{a.kind === 'trustline' ? `Trustline ${a.asset}` : `−${a.amount} ${a.asset}`}</AppText>
        </View>)}
      </Card>}

    </>}
    {view === 'manage' && mode === 'idle' && <View style={{ gap: 12 }}>
      <Action testID="wallet-browser-backup" secondary icon="shield" label={en ? 'Backup' : 'Sicherung'} onPress={() => setMode('backup')} />
      <Action testID="wallet-browser-delete" secondary danger icon="trash-2" label={en ? 'Delete' : 'Löschen'} onPress={() => setMode('delete')} />
    </View>}

    {mode === 'backup' && <Card style={{ gap: 10 }}>{pinBox(en ? 'Show backup' : 'Backup zeigen', 'eye', () => void run('backup', async current => {
      const p = pin; setPin(''); const result = await browserWallet.backup(network, p);
      if (current()) { setBackup(result); setAck(false); }
    }))}{error && <Notice error>{error}</Notice>}</Card>}
    <Modal visible={mode === 'delete'} transparent animationType="fade" onRequestClose={wipe}>
      <View style={{ flex: 1, justifyContent: 'center', padding: 22, backgroundColor: 'rgba(0,0,0,0.75)' }}>
        <Card style={{ gap: 14 }}>
          <AppText literal variant="label">{en ? 'Delete wallet?' : 'Wallet löschen?'}</AppText>
          <Notice error>{en
            ? 'This removes the key only from this browser, not the Stellar account or funds. Without your recovery phrase, the funds cannot be recovered.'
            : 'Nur der Schlüssel in diesem Browser wird gelöscht, nicht das Stellar-Konto oder Guthaben. Ohne Wiederherstellungswörter ist das Guthaben nicht wiederherstellbar.'}</Notice>
          {error && <Notice error>{error}</Notice>}
          <Action testID="wallet-browser-delete-go" danger icon="trash-2" label={en ? 'Delete wallet' : 'Wallet löschen'} busy={busy === 'delete'}
            onPress={() => void run('delete', async current => {
              await browserWallet.remove(network);
              if (current()) { setSnap(null); setMode('idle'); onDeleted?.(); }
            })} />
          <Action secondary label={en ? 'Cancel' : 'Abbrechen'} disabled={!!busy} onPress={wipe} />
        </Card>
      </View>
    </Modal>

    {receive && <ReceiveModal account={snap ?? { address: own.address, network, activated: null, balances: [] }} onClose={() => setReceive(false)} />}
    {pay && <BrowserPaymentModal network={network} onClose={() => { setPay(false); bump(); }} onResult={bump} />}
    {trust && <BrowserPaymentModal network={network} trustline={trust} onClose={() => { setTrust(null); bump(); }} onResult={bump} />}
  </View>;
}

const st = StyleSheet.create({
  secret: { borderWidth: 1, borderRadius: tokens.radius.md, padding: 14 },
  words: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  word: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5, minWidth: '30%' },
  recovery: { ...textStyles.small, borderWidth: 1, borderRadius: tokens.radius.md, minHeight: 96, padding: tokens.space.lg, fontFamily: textStyles.label.fontFamily, textAlignVertical: 'top' },
  bal: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
});
