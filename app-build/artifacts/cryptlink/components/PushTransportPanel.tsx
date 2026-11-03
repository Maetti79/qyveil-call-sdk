import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { AppText, Notice, layout } from '@/components/ui';
import { Chip, OpStatus, type Op, type Tr } from '@/components/pairing/kit';
import { useColors } from '@/hooks/useColors';
import { transportService } from '@/lib/transport/service';
import { PushSetupError } from '@/lib/transport/setup-errors';

type DeliveryState = 'queued' | 'sending' | 'stored' | 'retry';
export type PushView = {
  origin: string; enabled: boolean; routeReady: boolean; outbound: string;
  readiness?: 'ready' | 'peer-not-ready' | 'unavailable' | 'checking' | 'local-not-ready';
  deliveries: Record<string, { state: DeliveryState; attempts: number; progress?: number }>;
};
export type PushTransport = {
  view: PushView | null; loading: boolean; unavailable: boolean; error: boolean; running: boolean; reload: () => void;
};

/** Older native builds lack the transport module: treat any runtime/module error as unavailable. */
const looksUnavailable = (e: unknown) => {
  const m = e instanceof Error ? `${e.name} ${e.message}` : String(e ?? '');
  return /unavailable|not available|not supported|unsupported|native module|cannot find|undefined is not|is not a function|missing/i.test(m);
};

/**
 * One service subscription per screen. start() only runs while production,
 * unlocked and in the foreground; stopped on background, lock or unmount.
 */
export function usePushTransport({ production, unlocked, contactId }: { production: boolean; unlocked: boolean; contactId?: string }): PushTransport {
  const [view, setView] = useState<PushView | null>(null);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [running, setRunning] = useState(false);
  const idRef = useRef(contactId); idRef.current = contactId;
  const epoch = useRef(0);
  const live = production && unlocked && foreground;

  useEffect(() => {
    const sub = AppState.addEventListener('change', s => setForeground(s === 'active'));
    return () => sub.remove();
  }, []);

  const reload = useCallback(() => {
    const id = idRef.current; const mine = ++epoch.current;
    if (!id) { setView(null); return; }
    setLoading(true);
    transportService.view(id).then(v => {
      if (mine !== epoch.current) return;
      setView(v as PushView); setError(false); setUnavailable(false);
    }).catch(e => {
      if (mine !== epoch.current) return;
      if (looksUnavailable(e)) setUnavailable(true); else setError(true);
    }).finally(() => { if (mine === epoch.current) setLoading(false); });
  }, []);

  useEffect(() => {
    if (!live) { epoch.current++; setRunning(false); setView(null); return; }
    let stop: (() => void) | undefined; let unsubscribe: (() => void) | undefined;
    try {
      stop = transportService.start(true);
      unsubscribe = transportService.subscribe(() => reload());
      setRunning(true); setUnavailable(false);
    } catch (e) {
      setRunning(false);
      if (looksUnavailable(e)) setUnavailable(true); else setError(true);
    }
    return () => {
      epoch.current++;
      try { unsubscribe?.(); } catch { /* ignore */ }
      try { stop?.(); } catch { /* ignore */ }
      setRunning(false);
    };
  }, [live, reload]);

  useEffect(() => { if (live && running) reload(); else setView(null); }, [contactId, live, running, reload]);

  return { view, loading, unavailable, error, running, reload };
}

export const pushFailure = (e: unknown, t: Tr, fallback: string): Op => ({ state: 'error', text: e instanceof PushSetupError
  ? e.reason === 'peer-not-ready'
    ? t('Dieser Kontakt hat Push noch nicht aktiviert oder die Registrierung noch nicht abgeschlossen.', 'This contact has not enabled Push or has not finished registration.')
    : e.reason === 'local-not-ready'
      ? t('Aktiviere Push in den Einstellungen und warte auf die bestätigte Registrierung.', 'Enable Push in Settings and wait for confirmed registration.')
      : t('Push-Server nicht erreichbar oder Einrichtung nicht bestätigt. Automatischer neuer Versuch; nichts wurde als zugestellt markiert.', 'Push server unavailable or setup unconfirmed. Retrying automatically; nothing was marked delivered.')
  : looksUnavailable(e)
  ? t('Push-Versand ist in dieser App-Version nicht verfügbar. Bitte Qyveil aktualisieren.', 'Push delivery is unavailable in this app version. Please update Qyveil.')
  : fallback });

/** Per-contact push settings. Only rendered for confirmed contacts in production. */
export function PushTransportPanel({ push, t, disabled }: { contactId: string; push: PushTransport; t: Tr; disabled?: boolean }) {
  const c = useColors();
  const [op, setOp] = useState<Op>();
  const [busy, setBusy] = useState(false);
  const v = push.view;
  const text = push.unavailable
    ? t('Für Push Qyveil aktualisieren. QR, Audio, Teilen und Phone-to-Phone bleiben verfügbar.', 'Update Qyveil for Push. QR, audio, Share and Phone-to-Phone remain available.')
    : v?.routeReady ? t('Push bereit.', 'Push ready.')
      : v?.readiness === 'unavailable' || push.error
        ? t('Push-Einrichtung derzeit nicht erreichbar oder nicht bestätigt. Automatischer neuer Versuch.', 'Push setup is currently unavailable or unconfirmed. Retrying automatically.')
        : v?.readiness === 'peer-not-ready'
          ? t('Dieser Kontakt hat Push noch nicht aktiviert oder die Registrierung noch nicht abgeschlossen.', 'This contact has not enabled Push or has not finished registration.')
          : v?.readiness === 'local-not-ready'
            ? t('Dieses iPhone wird registriert. Den bestätigten Status findest du in den Einstellungen.', 'This iPhone is registering. Check confirmed status in Settings.')
            : t('Push wird automatisch eingerichtet. Beide Personen müssen Push in den Einstellungen aktivieren.', 'Push is being set up automatically. Both people must enable Push in Settings.');
  return <View testID="push-panel" style={st.wrap}>
    <View style={[layout.row, { gap: 8 }]}>
      <Feather name={v?.routeReady ? 'check-circle' : 'radio'} size={16} color={c.primary} />
      <AppText literal variant="label">Push</AppText>
    </View>
    <Notice error={push.unavailable || v?.readiness === 'unavailable' || push.error}>{text}</Notice>
    <AppText literal variant="small">{t('QR-verifizierter Kontakt → beide aktivieren Push → bereit. Kein zusätzlicher Code und keine Server-Adresse. Alle Übertragungswege nutzen denselben verschlüsselten Nachrichtenkanal.', 'QR-verified contact → both enable Push → ready. No extra code or server address. All transfer methods use the same encrypted message channel.')}</AppText>
    <Chip testID="push-reload" icon="refresh-cw" label={t('Status prüfen', 'Check status')}
      disabled={disabled || busy || !push.running} onPress={() => {
        setBusy(true); setOp(undefined);
        void transportService.synchronizeAutomatic().then(push.reload)
          .catch(e => setOp(pushFailure(e, t, t('Status nicht bestätigt.', 'Status unconfirmed.'))))
          .finally(() => setBusy(false));
      }} />
    <OpStatus op={op} testID="push-status" />
  </View>;
}

/** Per-message Push control for existing outbound messages. Never reads or imports. */
export function PushMessageAction({ contactId, messageId, push, t, disabled, onSetup, onStart, statusOnly = false }: { contactId: string; messageId: string; push: PushTransport; t: Tr; disabled?: boolean; onSetup?: () => void; onStart?: () => void; statusOnly?: boolean }) {
  const c = useColors();
  const [op, setOp] = useState<Op>();
  const [busy, setBusy] = useState(false);
  const v = push.view;
  if ((push.unavailable || !v || !v.enabled) && !onSetup) return null;
  const d = v?.deliveries[messageId];
  if (statusOnly && (!d || d.state === 'stored')) return null;
  const short = messageId.slice(0, 6);
  const ready = !!v?.enabled && v.routeReady && push.running;
  async function go(retry: boolean) {
    onStart?.();
    setBusy(true); setOp(undefined);
    try {
      if (!push.running || !v?.enabled) throw new PushSetupError('local-not-ready');
      if (retry) await transportService.retry(contactId); else await transportService.send(contactId, messageId);
      push.reload();
    }
    catch (e) { setOp(pushFailure(e, t, t('Push nicht gestartet. Nachricht bleibt gespeichert; Teilen funktioniert weiter.', 'Push not started. The message stays stored; Share still works.'))); }
    finally { setBusy(false); }
  }
  const label = !d ? null
    : d.state === 'stored' ? t('Verschlüsselt auf dem Gerät der anderen Person empfangen – nicht gelesen', 'Ciphertext received on recipient device – not read')
      : v?.readiness === 'peer-not-ready'
        ? t('Pausiert: Der Kontakt hat Push noch nicht aktiviert oder die Registrierung nicht abgeschlossen.', 'Paused: this contact has not enabled Push or finished registration.')
        : v?.readiness === 'unavailable'
          ? t('Wartet auf Verbindung – nicht zugestellt.', 'Waiting for connection — not delivered.')
      : d.state === 'sending' ? (d.progress === 100
          ? t('100 % an Transport übergeben · Warte auf Empfangsbestätigung', '100% handed to transport · Waiting for receipt')
          : d.progress !== undefined ? `${t('Wird gesendet', 'Sending')} · ${d.progress} %` : t('Verbindung wird hergestellt …', 'Establishing connection …'))
        : d.state === 'queued' ? t('Warte auf Verbindung zum anderen Gerät …', 'Waiting for connection to the other device …')
          : t('Nicht bestätigt · Automatischer neuer Versuch oder jetzt wiederholen', 'Not confirmed · Retrying automatically, or retry now');
  return <View style={[layout.row, { flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }]}>
    {label && <AppText literal variant="small" testID={`push-delivery-${short}`} style={{ color: d?.state === 'retry' ? c.destructive : d?.state === 'stored' ? c.primary : c.mutedForeground }}>{label}</AppText>}
    {!statusOnly && !d && <Chip testID={`push-send-${short}`} icon="send" label="Push"
      disabled={disabled || busy || push.unavailable} onPress={() => void go(false)} />}
    {d?.state === 'retry' && <Chip testID={`push-retry-${short}`} icon="refresh-cw" label={t('Erneut versuchen', 'Retry')}
      disabled={disabled || busy || !ready} onPress={() => void go(true)} />}
    {op && <View style={{ width: '100%' }}><OpStatus op={op} testID={`push-send-status-${short}`} /></View>}
  </View>;
}

const st = StyleSheet.create({
  wrap: { gap: 10, paddingTop: 6 },
});
