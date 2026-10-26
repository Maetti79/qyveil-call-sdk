import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, Image, Modal, Platform, Pressable, StyleSheet, View, type ViewProps } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { requireNativeView } from 'expo';
import { useKeepAwake } from 'expo-keep-awake';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText } from '@/components/ui';
import { useColors } from '@/hooks/useColors';
import { useLanguage } from '@/providers/LanguageProvider';
import { useAppLock } from '@/providers/AppLockProvider';
import { liveCalls } from '@/lib/live-calls/controller';
import type { CallState } from '@/lib/live-calls/state';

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
  'Invalid or unverified call signal': 'Ungültiges oder nicht verifiziertes Anrufsignal.',
  'Peer-to-peer connection ended': 'Die P2P-Verbindung wurde beendet.',
  'Push/P2P unavailable or the other phone has not enabled it': 'Push/P2P ist nicht verfügbar oder das andere Telefon hat es nicht aktiviert.',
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
  const { phase, mode, startedAt } = call;
  useEffect(() => {
    if (phase !== 'active') return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [phase]);
  useEffect(() => {
    if (phase !== 'ended') return;
    const id = setTimeout(() => liveCalls.dismiss(), 2500);
    return () => clearTimeout(id);
  }, [phase]);
  const secs = phase === 'active' && startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
  const clock = `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
  const video = mode === 'video';
  const surfaces = !!NativeVideo && video && (phase === 'active' || phase === 'securing') && liveCalls.available();
  const incoming = phase === 'incoming';
  const live = phase === 'active' || phase === 'securing';
  const status = {
    connecting: t('Verbinde …', 'Connecting …'), ringing: t('Klingelt …', 'Ringing …'),
    incoming: video ? t('Eingehender Videoanruf', 'Incoming video call') : t('Eingehender Audioanruf', 'Incoming audio call'),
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
      <View style={s.head}>
        <Image source={require('../assets/images/icon.png')} style={{ width: 36, height: 36 }} resizeMode="contain" accessibilityLabel="Qyveil" />
        <AppText literal variant="label" style={{ flex: 1 }}>Qyveil</AppText>
        <AppText literal variant="small" style={{ color: c.receive }}>{t('EXPERIMENTELL', 'EXPERIMENTAL')}</AppText>
      </View>
      <View style={s.mid}>
        {!surfaces && <View style={[s.avatar, { backgroundColor: c.receiveSecondary, borderColor: c.receiveBorder }]}>
          <Feather name={video ? 'video' : 'phone'} size={34} color={c.receive} /></View>}
        <AppText literal variant="title" style={{ textAlign: 'center' }}>{name}</AppText>
        <AppText literal style={{ color: phase === 'error' ? c.destructive : c.mutedForeground }}>{status}</AppText>
        {phase === 'error' && <AppText literal variant="small" style={{ color: c.destructive, textAlign: 'center', paddingHorizontal: 24 }}>
          {(call.error && (language === 'en' ? call.error : ERRORS[call.error] ?? 'Der Anruf ist fehlgeschlagen.')) || t('Der Anruf konnte nicht aufgebaut werden. Es wurde nichts gespeichert.', 'The call could not be set up. Nothing was saved.')}</AppText>}
        {phase !== 'error' && phase !== 'ended' && <AppText literal variant="small" style={{ color: c.mutedForeground, textAlign: 'center', paddingHorizontal: 24 }}>
          {t('Experimentell. Beide Apps müssen im Vordergrund bleiben.', 'Experimental. Both apps must stay in the foreground.')}</AppText>}
      </View>
      {surfaces && NativeVideo && call.camera && <View style={[s.local, { top: insets.top + 64, borderColor: c.border }]}>
        <NativeVideo remote={false} style={StyleSheet.absoluteFill} /></View>}
      <View style={s.controls}>
        {incoming ? <>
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
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 15, gap: 12 },
  mid: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  avatar: { width: 92, height: 92, borderRadius: 46, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  controls: { flexDirection: 'row', justifyContent: 'center', gap: 22, paddingHorizontal: 18, flexWrap: 'wrap' },
  round: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  local: { position: 'absolute', right: 16, width: 104, height: 148, borderRadius: 14, borderWidth: 1, overflow: 'hidden' },
});
