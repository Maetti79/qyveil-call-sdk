import React, { useEffect, useRef, useState } from 'react';
import { textStyles } from '@/constants/typography';
import { Modal, Platform, Pressable, Text, View } from 'react-native';
import colors from '@/constants/colors';
import { Feather } from '@expo/vector-icons';

export function MagnifyButton({ english, onPress }: { english: boolean; onPress: () => void }) {
  return <Pressable testID="message-image-magnify" accessibilityRole="button"
    accessibilityLabel={english ? 'Enlarge image' : 'Bild vergrößern'}
    onPress={event => { event.stopPropagation(); onPress(); }}
    style={{ position: 'absolute', right: 8, bottom: 8, width: 44, height: 44, borderRadius: 22,
      backgroundColor: '#000c', alignItems: 'center', justifyContent: 'center' }}>
    <Feather name="zoom-in" size={23} color={colors.themes.navy.foreground} />
  </Pressable>;
}

// Browser development preview only. Native images stay inside the privacy module.
export function BrowserImageZoom({ base64, english, onClose, onViewed }: { base64: string; english: boolean; onClose: () => void; onViewed?: () => void }) {
  const [loaded, setLoaded] = useState(false);
  const notifyViewed = useRef(onViewed); notifyViewed.current = onViewed;
  useEffect(() => {
    if (!loaded) return;
    let since: number | null = null, done = false;
    const timer = setInterval(() => {
      if (document.hidden || !document.hasFocus()) { since = null; return; }
      if (since === null) since = performance.now();
      else if (!done && performance.now() - since >= 1000) { done = true; notifyViewed.current?.(); }
    }, 50);
    return () => clearInterval(timer);
  }, [loaded]);
  const [position, setPosition] = useState({ scale: 1, x: 0, y: 0 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const previous = useRef<{ x: number; y: number; distance: number } | null>(null);
  const measure = () => {
    const points = [...pointers.current.values()];
    if (!points.length) return null;
    return { x: points.reduce((s, p) => s + p.x, 0) / points.length,
      y: points.reduce((s, p) => s + p.y, 0) / points.length,
      distance: points.length > 1 ? Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) : 0 };
  };
  const end = (id: number) => { pointers.current.delete(id); previous.current = measure(); };
  const zoom = (factor: number) => setPosition(p => {
    const scale = Math.max(1, Math.min(6, p.scale * factor));
    return scale === 1 ? { scale, x: 0, y: 0 } : { ...p, scale };
  });
  return <Modal visible transparent animationType="none" onRequestClose={onClose}>
    <View accessibilityViewIsModal style={{ flex: 1, backgroundColor: '#000', paddingTop: 48 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', padding: 12, gap: 12 }}>
        {([['minus', () => zoom(1 / 1.5), english ? 'Zoom out' : 'Verkleinern'],
          ['plus', () => zoom(1.5), english ? 'Zoom in' : 'Vergrößern'],
          ['x', onClose, english ? 'Close image' : 'Bild schließen']] as const).map(([icon, action, label]) =>
          <Pressable key={icon} accessibilityRole="button" accessibilityLabel={label} onPress={action}
            style={{ minWidth: 44, height: 44, paddingHorizontal: icon === 'x' ? 12 : 0, flexDirection: 'row', gap: 8,
              backgroundColor: icon === 'x' ? '#262626' : 'transparent', borderRadius: 12, alignItems: 'center', justifyContent: 'center' }}>
            <Feather name={icon} size={24} color={colors.themes.navy.foreground} />
            {icon === 'x' && <Text style={[textStyles.label, { color: colors.themes.navy.foreground }]}>{english ? 'Close' : 'Schließen'}</Text>}
          </Pressable>)}
      </View>
      <div role="img" aria-label={english ? 'Enlarged image. Pinch to zoom; drag to move.' : 'Vergrößertes Bild. Mit zwei Fingern zoomen und zum Verschieben ziehen.'}
        style={{ flex: 1, minHeight: 0, overflow: 'hidden', touchAction: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); previous.current = measure(); }}
        onPointerMove={e => {
          if (!pointers.current.has(e.pointerId)) return;
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          const next = measure(), before = previous.current; previous.current = next;
          if (next && before) setPosition(p => {
            const scale = Math.max(1, Math.min(6, p.scale * (before.distance && next.distance ? next.distance / before.distance : 1)));
            return scale === 1 ? { scale, x: 0, y: 0 } : { scale, x: p.x + next.x - before.x, y: p.y + next.y - before.y };
          });
        }}
        onPointerUp={e => end(e.pointerId)} onPointerCancel={e => end(e.pointerId)} onLostPointerCapture={e => end(e.pointerId)}
        onWheel={e => zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1)}
        onDoubleClick={() => setPosition({ scale: 1, x: 0, y: 0 })}>
        <img src={`data:image/jpeg;base64,${base64}`} alt="" draggable={false} onLoad={() => setLoaded(true)}
          style={{ width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none', userSelect: 'none',
            transform: `translate(${position.x}px, ${position.y}px) scale(${position.scale})` }} />
      </div>
    </View>
  </Modal>;
}
