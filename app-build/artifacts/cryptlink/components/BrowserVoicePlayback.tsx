import React, { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { base64 } from '@scure/base';
import { Action, AppText, Notice, type Tone } from './ui';
import { decodePeaks, formatClock, progressPercent } from './browser-voice-waveform';
import { useColors } from '@/hooks/useColors';
import { PlaybackCoverage } from '@/lib/media-viewing';

/** Development browser only. Native playback never crosses this surface. */
export function BrowserVoicePlayback({ data, english, onOpen, onClose, onQualified, tone }: {
  data: string; english: boolean; onOpen: () => boolean; onClose: () => void;
  onQualified?: () => void; tone?: Tone;
}) {
  const c = useColors();
  const accent = tone === 'receive' ? c.receive : c.primary;
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [pct, setPct] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [clock, setClock] = useState({ cur: 0, dur: 0 });
  const neutral = '#8A8A8A';
  const [trackW, setTrackW] = useState(0);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [url, setUrl] = useState('');
  const audio = useRef<HTMLAudioElement | null>(null);
  const coverage = useRef<PlaybackCoverage | null>(null);
  const qualified = useRef(false);
  const resumePosition = useRef(0);
  function track() {
    const p = audio.current;
    setPct(p ? progressPercent(p.currentTime, p.duration) : 0);
    setClock(p && Number.isFinite(p.duration) ? { cur: p.currentTime, dur: p.duration } : { cur: 0, dur: 0 });
    setPlaying(!!p && !p.paused && !p.ended);
  }
  function seekTo(target: number) {
    const p = audio.current; const dur = p?.duration;
    if (!p || !dur || !Number.isFinite(dur) || dur > 300.5 || !coverage.current) return;
    sample();
    coverage.current.discontinuity(p.currentTime, performance.now() / 1000, false);
    const t = Math.max(0, Math.min(dur, Number.isFinite(target) ? target : 0));
    p.currentTime = t;
    resumePosition.current = t;
    coverage.current.discontinuity(t, performance.now() / 1000, !p.paused);
    track();
  }
  function toggle() {
    const p = audio.current; if (!p) return;
    if (p.paused) { p.play().catch(() => setFailed(true)); } else p.pause();
  }
  function sample(ended = false) {
    const player = audio.current;
    if (!player || document.hidden || player.seeking) return;
    if (coverage.current?.sample(player.currentTime, performance.now() / 1000, !player.paused, ended) && !qualified.current) {
      qualified.current = true; onQualified?.();
    }
  }
  useEffect(() => {
    if (!open) return;
    const bytes = base64.decode(data);
    const source = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'audio/mp4' }));
    bytes.fill(0); setUrl(source);
    let stale = false;
    setPeaks(null); setPct(0); setPlaying(false); setClock({ cur: 0, dur: 0 });
    void decodePeaks(base64.decode(data)).then(r => { if (!stale) setPeaks(r); });
    return () => {
      stale = true; setPeaks(null);
      audio.current?.pause();
      if (audio.current) { audio.current.removeAttribute('src'); audio.current.load(); }
      URL.revokeObjectURL(source);
    };
  }, [data, open]);
  return <>
    <Action testID="voice-playback-open" icon="play" secondary label={english ? 'Play voice message' : 'Sprachnachricht anhören'}
      onPress={() => { if (onOpen()) setOpen(true); }} />
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'center', padding: 24, backgroundColor: c.background + 'EE' }}>
        <View accessibilityViewIsModal style={{ padding: 20, gap: 16, backgroundColor: c.card, borderRadius: 16 }}>
          <AppText literal variant="label">{english ? 'Voice message' : 'Sprachnachricht'}</AppText>
          <View accessible accessibilityRole="progressbar"
            accessibilityLabel={english ? 'Playback position' : 'Wiedergabeposition'}
            accessibilityValue={{ min: 0, max: 100, now: pct, text: `${pct}%` }}
            onLayout={e => setTrackW(e.nativeEvent.layout.width)}
            style={{ height: 40, justifyContent: 'center' }}>
            {peaks ? <>
              <Bars peaks={peaks} color={neutral} w={trackW} />
              <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${pct}%`, overflow: 'hidden' }}>
                <Bars peaks={peaks} color={accent} w={trackW} />
              </View>
            </> : <View style={{ height: 6, borderRadius: 3, backgroundColor: neutral, overflow: 'hidden' }}>
              <View style={{ height: 6, width: `${pct}%`, backgroundColor: accent }} />
            </View>}
          </View>
          {!!url && React.createElement('audio', {
            ref: audio, src: url, controls: false,
            disableRemotePlayback: true, preload: 'metadata',
            style: { display: 'none' }, onError: () => setFailed(true),
            onLoadedMetadata: () => {
              const duration = audio.current?.duration;
              if (!duration || !Number.isFinite(duration) || duration > 300.5) { audio.current?.pause(); setFailed(true); onClose(); }
              else { coverage.current = new PlaybackCoverage(duration); resumePosition.current = 0; track(); }
            },
            onPlay: () => {
              coverage.current?.discontinuity(resumePosition.current, performance.now() / 1000, true);
              sample(); track();
            },
            onPause: () => { sample(); track(); resumePosition.current = audio.current?.currentTime ?? 0; },
            onTimeUpdate: () => { sample(); track(); },
            onEnded: () => { sample(true); track(); resumePosition.current = 0; },
            onSeeking: () => { const p = audio.current; if (p) coverage.current?.discontinuity(p.currentTime, performance.now() / 1000, false); },
            onSeeked: () => { track(); const p = audio.current; if (p) { resumePosition.current = p.currentTime; coverage.current?.discontinuity(p.currentTime, performance.now() / 1000, !p.paused); } },
            onRateChange: () => { if (audio.current) audio.current.playbackRate = 1; },
          })}
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <AppText literal variant="small" accessibilityLabel={english ? 'Elapsed time' : 'Verstrichene Zeit'}>{formatClock(clock.cur)}</AppText>
            <AppText literal variant="small" accessibilityLabel={english ? 'Total duration' : 'Gesamtdauer'}>{formatClock(clock.dur)}</AppText>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 14 }}>
            {([
              ['voice-playback-start', 'skip-back', english ? 'Back to beginning' : 'Zurück zum Anfang', () => seekTo(0)],
              ['voice-playback-back10', 'rotate-ccw', english ? 'Rewind 10 seconds' : '10 Sekunden zurück', () => seekTo((audio.current?.currentTime ?? 0) - 10)],
              ['voice-playback-toggle', playing ? 'pause' : 'play', playing ? (english ? 'Pause' : 'Pause') : (english ? 'Play' : 'Wiedergabe'), toggle],
              ['voice-playback-fwd10', 'rotate-cw', english ? 'Forward 10 seconds' : '10 Sekunden vor', () => seekTo((audio.current?.currentTime ?? 0) + 10)],
            ] as const).map(([id, icon, label, fn]) => <Pressable key={id} testID={id} accessibilityRole="button" accessibilityLabel={label}
              disabled={!url || failed} onPress={fn} hitSlop={6}
              style={({ pressed }) => ({ width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center',
                backgroundColor: id === 'voice-playback-toggle' ? accent : c.secondary, opacity: !url || failed ? .4 : pressed ? .7 : 1 })}>
              <Feather name={icon} size={22} color={id === 'voice-playback-toggle' ? (tone === 'receive' ? c.receiveForeground : c.primaryForeground) : c.foreground} />
              {(id === 'voice-playback-back10' || id === 'voice-playback-fwd10') &&
                <AppText literal style={{ fontSize: 10, lineHeight: 12 }}>10 s</AppText>}
            </Pressable>)}
          </View>
          {failed && <Notice error>{english ? 'Playback failed.' : 'Wiedergabe fehlgeschlagen.'}</Notice>}
          <Action testID="voice-playback-close" icon="x" label={english ? 'Close' : 'Schließen'} onPress={onClose} />
        </View>
      </View>
    </Modal>
  </>;
}

function Bars({ peaks, color, w }: { peaks: number[]; color: string; w: number }) {
  return <View style={{ width: w || '100%', height: 40, flexDirection: 'row', alignItems: 'center', gap: 1 }}>
    {peaks.map((v, i) => <View key={i} style={{ flex: 1, height: Math.max(3, Math.round(v * 40)), borderRadius: 1, backgroundColor: color }} />)}
  </View>;
}
