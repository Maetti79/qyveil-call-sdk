import React, { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { base64 } from '@scure/base';
import { AppText, Notice, type Tone } from './ui';
import { decodePeaks, formatClock, progressPercent } from './browser-voice-waveform';
import { useColors } from '@/hooks/useColors';
import { PlaybackCoverage } from '@/lib/media-viewing';
let activePlayback: HTMLAudioElement | null = null;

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
  const neutral = c.mutedForeground + '66';
  const [trackW, setTrackW] = useState(0);
  const started = useRef(false);
  const [failed, setFailed] = useState(false);
  const [url, setUrl] = useState('');
  const audio = useRef<HTMLAudioElement | null>(null);
  const loadedPlayer = useRef<HTMLAudioElement | null>(null);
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
    if (p.paused && !started.current) {
      if (!onOpen()) return;
      started.current = true;
    }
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
    const bytes = base64.decode(data);
    const source = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'audio/mp4' }));
    bytes.fill(0); setUrl(source);
    let stale = false;
    started.current = false; qualified.current = false; coverage.current = null;
    setFailed(false); setPeaks(null); setPct(0); setPlaying(false); setClock({ cur: 0, dur: 0 });
    void decodePeaks(base64.decode(data)).then(r => { if (!stale) setPeaks(r); });
    return () => {
      stale = true; setPeaks(null);
      const player = loadedPlayer.current ?? audio.current;
      player?.pause();
      if (activePlayback === player) activePlayback = null;
      if (player) { player.removeAttribute('src'); player.load(); }
      loadedPlayer.current = null;
      URL.revokeObjectURL(source);
    };
  }, [data]);
  return <View testID="voice-playback-inline" style={{ gap: 8 }}>
          <View accessible accessibilityRole="progressbar"
            accessibilityLabel={english ? 'Playback position' : 'Wiedergabeposition'}
            accessibilityValue={{ min: 0, max: 100, now: pct, text: `${pct}%` }}
            onLayout={e => setTrackW(e.nativeEvent.layout.width)}
            style={{ height: 56, justifyContent: 'center' }}>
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
              loadedPlayer.current = audio.current;
              const duration = audio.current?.duration;
              if (!duration || !Number.isFinite(duration) || duration > 300.5) { audio.current?.pause(); setFailed(true); onClose(); }
              else { coverage.current = new PlaybackCoverage(duration); resumePosition.current = 0; track(); }
            },
            onPlay: () => {
              if (document.hidden || !started.current) { audio.current?.pause(); return; }
              if (activePlayback && activePlayback !== audio.current) activePlayback.pause();
              activePlayback = audio.current;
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
            <AppText literal variant="small" style={{ color: accent, fontVariant: ['tabular-nums'] }} accessibilityLabel={english ? 'Elapsed time' : 'Verstrichene Zeit'}>{formatClock(clock.cur)}</AppText>
            <AppText literal variant="small" accessibilityLabel={english ? 'Total duration' : 'Gesamtdauer'}>{formatClock(clock.dur)}</AppText>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 14 }}>
            {([
              ['voice-playback-start', 'skip-back', english ? 'Back to beginning' : 'Zurück zum Anfang', () => seekTo(0)],
              ['voice-playback-back10', 'rotate-ccw', english ? 'Rewind 10 seconds' : '10 Sekunden zurück', () => seekTo((audio.current?.currentTime ?? 0) - 10)],
              ['voice-playback-toggle', playing ? 'pause' : 'play', playing ? (english ? 'Pause' : 'Pause') : (english ? 'Play' : 'Wiedergabe'), toggle],
              ['voice-playback-fwd10', 'rotate-cw', english ? 'Forward 10 seconds' : '10 Sekunden vor', () => seekTo((audio.current?.currentTime ?? 0) + 10)],
            ] as const).map(([id, icon, label, fn]) => <Pressable key={id} testID={id} accessibilityRole="button" accessibilityLabel={label}
              disabled={!url || failed} onPress={event => { event.stopPropagation(); fn(); }} hitSlop={6}
              style={({ pressed }) => ({ width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center',
                backgroundColor: id === 'voice-playback-toggle' ? accent : c.secondary, opacity: !url || failed ? .4 : pressed ? .7 : 1 })}>
              <Feather name={icon} size={22} color={id === 'voice-playback-toggle' ? (tone === 'receive' ? c.receiveForeground : c.primaryForeground) : c.icon} />
              {(id === 'voice-playback-back10' || id === 'voice-playback-fwd10') &&
                <AppText literal style={{ fontSize: 10, lineHeight: 12 }}>10 s</AppText>}
            </Pressable>)}
          </View>
          {failed && <Notice error>{english ? 'Playback failed.' : 'Wiedergabe fehlgeschlagen.'}</Notice>}
  </View>;
}

function Bars({ peaks, color, w }: { peaks: number[]; color: string; w: number }) {
  return <View style={{ width: w || '100%', height: 56, flexDirection: 'row', alignItems: 'center', gap: 2 }}>
    {peaks.map((v, i) => <View key={i} style={{ flex: 1, height: Math.max(4, Math.round(v * 56)), borderRadius: 2, backgroundColor: color }} />)}
  </View>;
}
