import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, Modal, Platform, Pressable, StyleSheet, View, type ViewProps } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { requireNativeView } from 'expo';
import { useKeepAwake } from 'expo-keep-awake';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText } from '@/components/ui';
import { ThemedLogo } from '@/components/ThemedLogo';
import { useColors } from '@/hooks/useColors';
import { useLanguage } from '@/providers/LanguageProvider';
import { useAppLock } from '@/providers/AppLockProvider';
import { liveCalls } from '@/lib/live-calls/controller';
import type { CallMode, CallState } from '@/lib/live-calls/state';
import { callPreferences } from '@/lib/live-calls/preferences';
import { AudioLevelMeter } from '@/components/AudioLevelMeter';

type VideoProps = ViewProps & { remote: boolean };
let NativeVideo: React.ComponentType<VideoProps> | null = null;
if (Platform.OS === 'ios') {
  try { NativeVideo = requireNativeView('QyveilCallCandidate') as React.ComponentType<VideoProps>; } catch { NativeVideo = null; }
}
const ERRORS: Record<string, string> = {
  'Call could not be secured or connected': 'Der Anruf konnte nicht gesichert oder verbunden werden.',
  'Call media protection or connection failed': 'Medienschutz oder Verbindung des Anrufs ist fehlgeschlagen.',
  'Call permissions, media protection or key establishment failed': 'Berechtigungen, Medienschutz oder Schlüsselaufbau sind fehlgeschlagen.',
  'Call setup failed': 'Der Anruf konnte nicht eingerichtet werden.',
  'Call signaling failed': 'Die Anrufsignalisierung ist fehlgeschlagen.',
  'Call timed out': 'Zeitüberschreitung beim Anruf.',
  'Camera control failed': 'Die Kamera konnte nicht gesteuert werden.',
  'Camera switch failed': 'Die Kamera konnte nicht gewechselt werden.',
  'Microphone control failed': 'Das Mikrofon konnte nicht gesteuert werden.',
  'Audio output control failed': 'Die Audioausgabe konnte nicht umgeschaltet werden.',
  'System call control failed': 'Die iPhone-Anrufsteuerung ist fehlgeschlagen.',
  'Invalid or unverified call signal': 'Ungültiges oder nicht verifiziertes Anrufsignal.',
  'Peer-to-peer connection ended': 'Die P2P-Verbindung wurde beendet.',
  'Push/P2P unavailable or the other phone has not enabled it': 'Push/P2P ist nicht verfügbar oder das andere Telefon hat es nicht aktiviert.',
  'Push/P2P is not ready on this iPhone. Open Settings and check Push registration.': 'Push/P2P ist auf diesem iPhone noch nicht bereit. Prüfe die Push-Registrierung in den Einstellungen.',
  'The other phone is not ready for Push/P2P. Open Qyveil on both phones and try again.': 'Das andere Telefon ist für Push/P2P noch nicht bereit. Öffne Qyveil auf beiden Telefonen und versuche es erneut.',
  'The server does not support call setup. Publish the updated backend.': 'Der Server unterstützt den Anrufaufbau nicht. Veröffentliche das aktualisierte Backend.',
  'Call setup was not authorized. Check the connection and Push settings on both phones.': 'Der Anrufaufbau wurde nicht autorisiert. Prüfe die Verbindung und Push-Einstellungen auf beiden Telefonen.',
  'The recipient is busy or its call registration is not ready. Open Qyveil and check call settings on that iPhone.': 'Das andere Telefon ist besetzt oder seine Anrufregistrierung ist noch nicht bereit. Öffne dort Qyveil und prüfe die Anrufeinstellungen.',
  'The server could not send the call notification through Apple. Text Push may still work.': 'Der Server konnte die Anrufmitteilung nicht über Apple senden. Push für Textnachrichten kann trotzdem funktionieren.',
  'Too many call attempts. Wait a moment and try again.': 'Zu viele Anrufversuche. Warte kurz und versuche es erneut.',
  'The call setup server could not be reached or returned an invalid response.': 'Der Server für den Anrufaufbau war nicht erreichbar oder hat eine ungültige Antwort gesendet.',
  'The recipient disabled this call type': 'Die andere Person hat diese Anrufart deaktiviert.',
  'The recipient is already in a call': 'Die andere Person telefoniert bereits.',
  'The call was declined': 'Der Anruf wurde abgelehnt.',
  'The recipient cannot accept calls': 'Die andere Person kann gerade keine Anrufe annehmen.',
  'New iOS build required for live calls': 'Neuer iPhone-Build für Anrufe erforderlich.',
  'Enable this call type in Settings': 'Diese Anrufart in den Einstellungen aktivieren.',
  'A call is already running': 'Es läuft bereits ein Anruf.',
};
const subscribe = (fn: () => void) => liveCalls.subscribe(fn);
const snapshot = () => liveCalls.getSnapshot();
const subscribePrefs = (fn: () => void) => callPreferences.subscribe(fn);
let prefsCache = callPreferences.current();
const prefsSnapshot = () => {
  const next = callPreferences.current();
  if (next.audio !== prefsCache.audio || next.video !== prefsCache.video) prefsCache = next;
  return prefsCache;
};

export function LiveCallHost() {
  const call = useSyncExternalStore(subscribe, snapshot, snapshot);
  const { unlocked } = useAppLock();
  useEffect(() => { if (unlocked) void liveCalls.initialize().catch(() => undefined); }, [unlocked]);
  useEffect(() => {
    if (!unlocked) liveCalls.suspend();
    // Only background suspends; inactive also occurs during iOS permission dialogs.
    const sub = AppState.addEventListener('change', s => {
      if (s === 'background') liveCalls.suspend();
      else if (s === 'active' && unlocked) void liveCalls.initialize().catch(() => undefined);
    });
    return () => { sub.remove(); liveCalls.suspend(); };
  }, [unlocked]);
  if (!unlocked || call.phase === 'idle') return null;
  return <CallModal call={call} />;
}

function CallModal({ call }: { call: CallState }) {
  useKeepAwake();
  const c = useColors(); const insets = useSafeAreaInsets();
  const { language } = useLanguage(); const t = (de: string, en: string) => language === 'en' ? en : de;
  const [now, setNow] = useState(Date.now());
  const [showAudioDiagnostics, setShowAudioDiagnostics] = useState(false);
  const { phase, mode, startedAt } = call;
  useEffect(() => {
    if (phase !== 'active') return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [phase]);
  const prefs = useSyncExternalStore(subscribePrefs, prefsSnapshot, prefsSnapshot);
  const [choosing, setChoosing] = useState(false);
  const [choiceError, setChoiceError] = useState(false);
  // Live meters: poll real stats every 350ms while active; next request only after the previous settles.
  useEffect(() => {
    if (phase !== 'active') return;
    let stopped = false; let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try { await liveCalls.refreshAudioDiagnostics(); } catch { /* meter shows unavailable */ }
      if (!stopped) timer = setTimeout(() => void tick(), 350);
    };
    void tick();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [phase]);
  useEffect(() => { if (phase !== 'selecting') setChoosing(false); }, [phase]);
  const pick = (m: CallMode) => {
    if (choosing || !call.connection) return;
    setChoiceError(false);
    setChoosing(true);
    void liveCalls.start(call.connection, call.name || '', m).catch(() => {
      setChoosing(false); setChoiceError(true);
    });
  };
  useEffect(() => {
    if (phase !== 'ended') return;
    const id = setTimeout(() => liveCalls.dismiss(), 2500);
    return () => clearTimeout(id);
  }, [phase]);
  const secs = phase === 'active' && startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
  const clock = `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
  const video = mode === 'video';
  // The negotiated mode covers remote-only video too: a disabled local camera
  // must not bring diagnostic panels back over the other person's video.
  const showAudioPanels = phase === 'active' && !video;
  const surfaces = !!NativeVideo && video && (phase === 'active' || phase === 'securing') && liveCalls.available();
  const incoming = phase === 'incoming';
  const selecting = phase === 'selecting';
  const diag = call.audioDiagnostics;
  const live = phase === 'active' || phase === 'securing';
  const status = {
    connecting: t('Verbinde …', 'Connecting …'), ringing: t('Klingelt …', 'Ringing …'),
    incoming: video ? t('Eingehender Videoanruf', 'Incoming video call') : t('Eingehender Audioanruf', 'Incoming audio call'),
    selecting: t('Anrufart wählen', 'Choose call type'),
    securing: t('Verbindung wird gesichert …', 'Securing connection …'), active: clock,
    ended: t('Anruf beendet', 'Call ended'), error: t('Anruf fehlgeschlagen', 'Call failed'), idle: '',
  }[phase];
  const name = call.name || t('Kontakt', 'Contact');
  const Round = ({ icon, label, onPress, on = false, danger = false, good = false, testID }: {
    icon: React.ComponentProps<typeof Feather>['name']; label: string; onPress: () => void; on?: boolean; danger?: boolean; good?: boolean; testID: string }) =>
    <View style={{ alignItems: 'center', gap: 6 }}>
      <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
        style={({ pressed }) => [s.round, { backgroundColor: danger ? c.destructive : good ? c.primary : on ? c.foreground : c.secondary, opacity: pressed ? .7 : 1 }]}>
        <Feather name={icon} size={24} color={danger ? c.destructiveForeground : good ? c.primaryForeground : on ? c.background : c.foreground} />
      </Pressable>
      <AppText literal variant="small" style={{ color: c.mutedForeground }}>{label}</AppText>
    </View>;
  return <Modal visible animationType="fade" presentationStyle="fullScreen" statusBarTranslucent
    onRequestClose={() => { if (incoming) liveCalls.decline(); else if (live || phase === 'connecting' || phase === 'ringing') liveCalls.hangup(); else liveCalls.dismiss(); }}>
    <View testID="live-call" accessibilityViewIsModal style={{ flex: 1, backgroundColor: c.background, paddingTop: Platform.OS === 'web' ? 67 : insets.top, paddingBottom: Math.max(insets.bottom, 20) }}>
      {surfaces && NativeVideo && <NativeVideo remote style={StyleSheet.absoluteFill} />}
      <View style={s.head} testID="call-header">
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <View testID="call-header-identity" style={s.brand} accessible accessibilityRole="header" accessibilityLabel="Qyveil">
            <ThemedLogo size={24} />
            <AppText literal variant="label" style={{ color: c.primary }}>Qyveil</AppText>
          </View>
          <AppText literal variant="label" testID="call-header-contact" numberOfLines={1} ellipsizeMode="tail"
            accessibilityLabel={`${t('Kontakt', 'Contact')}: ${name}`} style={{ color: c.foreground }}>{name}</AppText>
        </View>
        <AppText literal variant="label" testID="call-header-timer" numberOfLines={1}
          accessibilityLabel={phase === 'active' ? `${t('Anrufdauer', 'Call duration')} ${clock}` : status}
          style={{ alignSelf: 'flex-start', flexShrink: 0, maxWidth: '40%', textAlign: 'right', color: phase === 'error' ? c.destructive : phase === 'active' ? c.primary : c.mutedForeground, fontVariant: ['tabular-nums'] }}>{status}</AppText>
      </View>
      <View style={s.mid}>
        {surfaces && NativeVideo && call.camera && <View testID="call-local-preview" style={[s.local, { top: 8, borderColor: c.border }]}>
          <NativeVideo remote={false} style={StyleSheet.absoluteFill} /></View>}
        {!surfaces && <View style={[s.avatar, { backgroundColor: c.receiveSecondary, borderColor: c.receiveBorder }]}>
          <Feather name={selecting ? 'shield' : video ? 'video' : 'phone'} size={40} color={c.receive} /></View>}
        {!surfaces && phase !== 'active' && <AppText literal style={{ color: phase === 'error' ? c.destructive : c.mutedForeground }}>{status}</AppText>}
        {phase === 'error' && <AppText literal variant="small" style={{ color: c.destructive, textAlign: 'center', paddingHorizontal: 24 }}>
          {(call.error && (language === 'en' ? call.error : ERRORS[call.error] ?? 'Der Anruf ist fehlgeschlagen.')) || t('Der Anruf konnte nicht aufgebaut werden. Es wurde nichts gespeichert.', 'The call could not be set up. Nothing was saved.')}</AppText>}
        {phase === 'error' && call.systemDiagnostic && <AppText literal variant="small" testID="call-system-diagnostic"
          style={{ color: c.mutedForeground, textAlign: 'center', paddingHorizontal: 24 }}>
          {t('Diagnosecode', 'Diagnostic code')}: {call.systemDiagnostic}
        </AppText>}
        {selecting && <AppText literal variant="small" testID="call-select-note" style={{ color: c.foreground, textAlign: 'center', paddingHorizontal: 28 }}>
          {t('Noch keine Verbindung. Erst nach deiner Wahl wird der Kontakt angerufen und Mikrofon oder Kamera geöffnet.', 'No connection yet. The contact is only called, and microphone or camera opened, after you choose.')}</AppText>}
        {selecting && <View style={s.choices}>
          {([['audio', 'phone', t('Audioanruf', 'Audio call'), t('Nur Ton', 'Voice only'), prefs.audio],
            ['video', 'video', t('Videoanruf mit Audio', 'Video call with audio'), t('Kamera und Ton', 'Camera and voice'), prefs.video]] as const)
            .map(([m, icon, label, sub, enabled]) => <Pressable key={m} testID={`call-choose-${m}`} accessibilityRole="button"
              accessibilityLabel={label} accessibilityHint={enabled ? sub : t('In den Einstellungen deaktiviert', 'Disabled in Settings')}
              accessibilityState={{ disabled: !enabled || choosing, busy: choosing }} disabled={!enabled || choosing} onPress={() => pick(m)}
              style={({ pressed }) => [s.choice, { borderColor: enabled ? (m === 'audio' ? c.primary : c.receive) : c.border,
                backgroundColor: m === 'audio' ? c.secondary : c.receiveSurface, opacity: !enabled ? .45 : pressed || choosing ? .7 : 1 }]}>
              <Feather name={icon} size={22} color={enabled ? (m === 'audio' ? c.primary : c.receive) : c.mutedForeground} />
              <View style={{ flex: 1 }}>
                <AppText literal variant="label">{label}</AppText>
                <AppText literal variant="small" style={{ color: c.mutedForeground }}>
                  {enabled ? sub : t('In den Einstellungen deaktiviert', 'Disabled in Settings')}</AppText>
              </View>
            </Pressable>)}
          {!prefs.audio && !prefs.video && <AppText literal variant="small" style={{ color: c.destructive, textAlign: 'center' }}>
            {t('Beide Anrufarten sind aus. In den Einstellungen aktivieren.', 'Both call types are off. Enable them in Settings.')}</AppText>}
          {choiceError && <AppText literal variant="small" style={{ color: c.destructive, textAlign: 'center' }}>
            {t('Der Anruf konnte nicht gestartet werden. Prüfe die Anrufeinstellungen und versuche es erneut.', 'The call could not be started. Check call settings and try again.')}</AppText>}
        </View>}
        {showAudioPanels && <View testID="call-levels" style={s.levels}>
          <AudioLevelMeter testID="call-level-mic" tone="local" label={t('Mikrofon', 'Microphone')} muted={call.muted}
            level={diag && diag.inputAvailable && diag.micLevelAvailable ? diag.micLevel : undefined}
            unavailableText={t('nicht verfügbar', 'unavailable')} mutedText={t('stumm', 'muted')} />
          <AudioLevelMeter testID="call-level-remote" tone="remote" label={t('Empfangen', 'Received')}
            level={diag?.remoteLevelAvailable ? diag.remoteLevel : undefined}
            unavailableText={t('nicht verfügbar', 'unavailable')} mutedText="" />
        </View>}
        {showAudioPanels && <Pressable testID="call-audio-diagnostics-toggle" accessibilityRole="button"
          accessibilityState={{ expanded: showAudioDiagnostics }}
          onPress={() => setShowAudioDiagnostics(value => !value)}>
          <AppText literal variant="small" style={{ color: c.receive }}>
            {showAudioDiagnostics ? t('Audiodiagnose ausblenden', 'Hide audio diagnostics') : t('Audiodiagnose anzeigen', 'Show audio diagnostics')}
          </AppText>
        </Pressable>}
        {showAudioPanels && showAudioDiagnostics && <AppText testID="call-audio-diagnostics" literal variant="small"
          style={{ color: c.mutedForeground, textAlign: 'center', paddingHorizontal: 20 }}>
          {call.audioDiagnostics ? [
            `${t('Mikrofon', 'Microphone')}: ${Math.round(call.audioDiagnostics.micLevel * 100)}% · ${t('Empfangspegel', 'Received level')}: ${Math.round(call.audioDiagnostics.remoteLevel * 100)}%`,
            `${t('Audiopakete', 'Audio packets')}: ↑ ${call.audioDiagnostics.sent} · ↓ ${call.audioDiagnostics.received} · ${t('Samples', 'Samples')}: ${call.audioDiagnostics.samples}`,
            `${t('Lautstärke', 'Volume')}: ${Math.round(call.audioDiagnostics.volume * 100)}% · ${({
              speaker: t('Lautsprecher', 'Speaker'), receiver: t('Hörer', 'Receiver'),
              external: t('Extern', 'External'), none: t('Kein Ausgang', 'No output'),
            })[call.audioDiagnostics.route]}`,
            `${t('Eingang verfügbar', 'Input available')}: ${call.audioDiagnostics.inputAvailable ? t('Ja', 'Yes') : t('Nein', 'No')} · ${t('Audio aktiv', 'Audio enabled')}: ${call.audioDiagnostics.audioEnabled ? t('Ja', 'Yes') : t('Nein', 'No')}`,
            call.audioDiagnostics.playoutAvailable
              ? `${t('Wiedergabe läuft', 'Playback running')}: ${call.audioDiagnostics.playing ? t('Ja', 'Yes') : t('Nein', 'No')} · ${t('Aufnahme läuft', 'Recording running')}: ${call.audioDiagnostics.recording ? t('Ja', 'Yes') : t('Nein', 'No')}`
              : t('Wiedergabestatus nicht verfügbar – nativen Build aktualisieren.', 'Playback status unavailable — update the native build.'),
          ].join('\n') : t('Audiodiagnose noch nicht verfügbar.', 'Audio diagnostics not available yet.')}
        </AppText>}
      </View>
      <View style={[s.controls, { backgroundColor: c.card + 'E6' }]}>
        {selecting ? <>
          <Round testID="call-cancel" icon="x" label={t('Abbrechen', 'Cancel')} onPress={() => liveCalls.dismiss()} />
        </> : incoming ? <>
          <Round testID="call-decline" icon="phone-off" danger label={t('Ablehnen', 'Decline')} onPress={() => liveCalls.decline()} />
          <Round testID="call-accept" icon={video ? 'video' : 'phone'} good label={t('Annehmen', 'Accept')} onPress={() => void liveCalls.accept().catch(() => undefined)} />
        </> : phase === 'error' || phase === 'ended' ? <>
          <Round testID="call-dismiss" icon="x" label={t('Schließen', 'Close')} onPress={() => liveCalls.dismiss()} />
        </> : <>
          <Round testID="call-mute" icon={call.muted ? 'mic-off' : 'mic'} on={call.muted} label={call.muted ? t('Stumm', 'Muted') : t('Mikrofon', 'Mic')} onPress={() => liveCalls.mute()} />
          <Round testID="call-speaker" icon={call.speaker ? 'volume-2' : 'phone'} on={call.speaker} label={t('Lautsprecher', 'Speaker')} onPress={() => liveCalls.speaker()} />
          {video && <Round testID="call-camera" icon={call.camera ? 'video' : 'video-off'} on={!call.camera} label={t('Kamera', 'Camera')} onPress={() => liveCalls.camera()} />}
          {video && <Round testID="call-switch" icon="refresh-cw" label={t('Wechseln', 'Flip')} onPress={() => liveCalls.switchCamera()} />}
          <Round testID="call-end" icon="phone-off" danger label={t('Beenden', 'End')} onPress={() => liveCalls.hangup()} />
        </>}
      </View>
    </View>
  </Modal>;
}
const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 15, gap: 12, minHeight: 60 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 },
  mid: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  choices: { alignSelf: 'stretch', gap: 10, paddingHorizontal: 22, marginTop: 6 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 18, borderRadius: 18, borderWidth: 1.5, minHeight: 72 },
  levels: { alignSelf: 'stretch', gap: 12, paddingHorizontal: 18 },
  avatar: { width: 112, height: 112, borderRadius: 56, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  controls: { flexDirection: 'row', justifyContent: 'center', gap: 18, marginHorizontal: 12, paddingVertical: 16, paddingHorizontal: 12, flexWrap: 'wrap', borderRadius: 28 },
  round: { width: 68, height: 68, borderRadius: 34, alignItems: 'center', justifyContent: 'center' },
  local: { position: 'absolute', right: 16, width: 104, height: 148, borderRadius: 14, borderWidth: 1, overflow: 'hidden' },
});
