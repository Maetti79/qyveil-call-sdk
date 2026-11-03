import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Modal, View } from 'react-native';
import { Action, AppText, Notice, layout } from '@/components/ui';
import { useColors } from '@/hooks/useColors';
import {
  discardVoiceRecording, previewVoiceRecording, startVoiceRecording, stopVoicePreview, stopVoiceRecording,
  voiceAvailable, voiceRecordingStatus, type PickedVoice,
} from '@/lib/voice-messages/recording';

const MAX = 300;
const WARN = 270;
type Phase = 'starting' | 'recording' | 'review' | 'unavailable' | 'error';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export function VoiceRecordingModal({ visible, onClose, onUse, useLabel, t }: {
  visible: boolean; onClose: () => void; onUse: (value: PickedVoice) => void | Promise<void>; useLabel?: string; t: (de: string, en: string) => string;
}) {
  const c = useColors();
  const [phase, setPhase] = useState<Phase>('starting');
  const [seconds, setSeconds] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const session = useRef(0);
  const disposal = useRef<Promise<void>>(Promise.resolve());
  const picked = useRef<PickedVoice | null>(null);
  const starting = useRef(false);
  const busyRef = useRef(false);
  const phaseRef = useRef<Phase>('starting');
  const setPh = (p: Phase) => { phaseRef.current = p; setPhase(p); };

  /** Invalidates the session and serialises native teardown; later starts await it. */
  const dispose = useCallback((): Promise<void> => {
    session.current += 1;
    picked.current = null;
    busyRef.current = false;
    disposal.current = disposal.current.then(async () => {
      await stopVoicePreview().catch(() => undefined);
      await discardVoiceRecording().catch(() => undefined);
    });
    return disposal.current;
  }, []);

  const begin = useCallback(async () => {
    const cleanup = dispose();
    const id = session.current;
    await cleanup;
    if (id !== session.current) return;
    picked.current = null; busyRef.current = false;
    setError(null); setSeconds(0); setPlaying(false); setBusy(false); setPh('starting');
    if (!voiceAvailable()) { setPh('unavailable'); return; }
    starting.current = true;
    try {
      await startVoiceRecording();
      if (id !== session.current) return;
      setPh('recording');
    } catch (e) {
      if (id !== session.current) return;
      const m = e instanceof Error ? e.message : '';
      setError(/permission|denied|berechtig/i.test(m)
        ? t('Mikrofonzugriff verweigert. Bitte in den iPhone-Einstellungen erlauben.', 'Microphone access denied. Please allow it in iPhone Settings.')
        : /native|module|build/i.test(m)
          ? t('Sprachaufnahme fehlt in diesem Build. Bitte die aktuelle App-Version installieren.', 'Voice recording is missing in this build. Please install the current app version.')
          : t('Aufnahme konnte nicht gestartet werden.', 'Recording could not be started.'));
      setPh('error');
    } finally { if (id === session.current) starting.current = false; }
  }, [dispose, t]);

  const beginRef = useRef(begin); beginRef.current = begin;
  const disposeRef = useRef(dispose); disposeRef.current = dispose;

  useEffect(() => {
    if (!visible) return;
    void beginRef.current();
    return () => { void disposeRef.current(); };
  }, [visible]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', s => {
      if (!visible) return;
      if (s === 'background' || (s === 'inactive' && !starting.current && phaseRef.current !== 'starting')) {
        void disposeRef.current();
        setPh('error'); setError(t('Aufnahme beim Verlassen der App verworfen.', 'Recording discarded when the app was left.'));
      }
    });
    return () => sub.remove();
  }, [visible, t]);

  const finish = useCallback(async (id: number) => {
    try {
      const v = await stopVoiceRecording();
      if (id !== session.current) return;
      picked.current = v; setSeconds(Math.min(MAX, Math.round(v.duration))); setPh('review');
    } catch {
      if (id !== session.current) return;
      setError(t('Aufnahme konnte nicht beendet werden.', 'Recording could not be finished.')); setPh('error');
    }
  }, [t]);

  useEffect(() => {
    if (!visible || phase !== 'recording') return;
    const id = session.current; let live = true; let inflight = false;
    const h = setInterval(async () => {
      if (inflight) return; inflight = true;
      try {
        const s = await voiceRecordingStatus();
        if (!live || id !== session.current) return;
        setSeconds(Math.min(MAX, Math.floor(s.seconds)));
        if (!s.recording || s.seconds >= MAX) { live = false; clearInterval(h); await finish(id); }
      } catch { /* transient */ } finally { inflight = false; }
    }, 400);
    return () => { live = false; clearInterval(h); };
  }, [visible, phase, finish]);

  useEffect(() => {
    if (!visible || !playing) return;
    const id = session.current; let live = true;
    const h = setInterval(async () => {
      try { const s = await voiceRecordingStatus(); if (live && id === session.current && !s.playing) setPlaying(false); } catch { /* ignore */ }
    }, 500);
    return () => { live = false; clearInterval(h); };
  }, [visible, playing]);

  const guard = async (fn: () => Promise<void>) => {
    if (busyRef.current) return; busyRef.current = true; setBusy(true);
    const id = session.current;
    try { await fn(); } finally { if (id === session.current) { busyRef.current = false; setBusy(false); } }
  };

  const stop = () => guard(async () => { await finish(session.current); });
  const preview = () => guard(async () => {
    const id = session.current; setError(null);
    try {
      if (playing) { await stopVoicePreview(); if (id === session.current) setPlaying(false); }
      else { await previewVoiceRecording(); if (id === session.current) setPlaying(true); }
    } catch { if (id === session.current) setError(t('Wiedergabe nicht möglich.', 'Playback failed.')); }
  });
  const redo = () => guard(async () => { busyRef.current = false; await begin(); });
  const close = async () => { await dispose(); onClose(); };
  const use = () => guard(async () => {
    const id = session.current; const v = picked.current; if (!v) return; setError(null);
    try {
      await stopVoicePreview().catch(() => undefined);
      if (id !== session.current) return;
      setPlaying(false);
      await onUse(v);
      if (id !== session.current) return;
      await dispose(); onClose();
    } catch (e) {
      if (id === session.current) setError(e instanceof Error && e.message ? e.message : t('Senden fehlgeschlagen. Die Aufnahme ist noch vorhanden.', 'Sending failed. The recording is still here.'));
    }
  });

  const left = MAX - seconds;
  const warn = phase === 'recording' && seconds >= WARN;
  const shown = clock(seconds);
  const label = phase === 'recording'
    ? (warn ? t(`Noch ${left} Sekunden`, `${left} seconds left`) : t('Aufnahme läuft', 'Recording'))
    : phase === 'review' ? t('Aufnahme bereit', 'Recording ready') : '';

  return <Modal visible={visible} transparent animationType="fade" onRequestClose={() => { if (!busyRef.current) void close(); }}>
    <View style={{ flex: 1, justifyContent: 'center', padding: 20, backgroundColor: 'rgba(0,0,0,0.5)' }} accessibilityViewIsModal>
      <View testID="voice-recording-modal" accessibilityLabel={t('Sprachnachricht', 'Voice message')}
        style={{ backgroundColor: c.card, borderColor: c.border, borderWidth: 1, borderRadius: 16, padding: 18, gap: 14 }}>
        <AppText literal variant="title">{t('Sprachnachricht', 'Voice message')}</AppText>
        {phase === 'unavailable' && <Notice error>{t('Sprachaufnahme ist hier nicht verfügbar. Bitte die iPhone-App verwenden.', 'Voice recording is not available here. Please use the iPhone app.')}</Notice>}
        {phase === 'starting' && <AppText literal variant="small" testID="voice-status" style={{ color: c.mutedForeground }}>{t('Mikrofon wird vorbereitet …', 'Preparing microphone…')}</AppText>}
        {(phase === 'recording' || phase === 'review') && <View style={{ alignItems: 'center', gap: 4 }}>
          <AppText literal testID="voice-timer" accessibilityRole="timer" accessibilityLiveRegion="polite"
            variant="title">{shown}
            {warn && <AppText literal variant="title" style={{ color: c.destructive }}>{` (-${left} s)`}</AppText>}
          </AppText>
          <AppText literal variant="small" testID="voice-status" accessibilityLiveRegion="polite"
            style={{ color: warn ? c.destructive : c.mutedForeground }}>{`${label} · max. ${clock(MAX)}`}</AppText>
        </View>}
        {error && <Notice error>{error}</Notice>}
        {phase === 'recording' && <Action testID="voice-stop" icon="square" label={t('Aufnahme beenden', 'Stop recording')} busy={busy} onPress={() => void stop()} />}
        {phase === 'review' && <>
          <Action testID="voice-preview" icon={playing ? 'pause' : 'play'} secondary disabled={busy}
            label={playing ? t('Wiedergabe stoppen', 'Stop playback') : t('Anhören', 'Play')} onPress={() => void preview()} />
          <Action testID="voice-send" icon={useLabel ? 'check' : 'lock'} label={useLabel ?? t('Verschlüsseln & senden', 'Encrypt & send')} busy={busy} onPress={() => void use()} />
          <Action testID="voice-rerecord" icon="trash-2" secondary danger disabled={busy} label={t('Löschen & neu aufnehmen', 'Delete & re-record')} onPress={() => void redo()} />
        </>}
        {phase === 'error' && <Action testID="voice-retry" secondary label={t('Erneut versuchen', 'Try again')} onPress={() => void begin()} />}
        <View style={layout.row}>
          <View style={{ flex: 1 }}><Action testID="voice-cancel" label={t('Abbrechen', 'Cancel')} secondary disabled={busy && phase === 'review'} onPress={() => void close()} /></View>
        </View>
      </View>
    </View>
  </Modal>;
}
