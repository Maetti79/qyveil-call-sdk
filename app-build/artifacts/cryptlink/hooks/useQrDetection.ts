import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, type LayoutChangeEvent } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { qrDetectionRect, type QrMarkerRect } from '@/lib/qr-detection';

// Expo suppresses identical scan events briefly. Keep the last real detection
// visible across that interval, but never leave an old box indefinitely.
export const QR_MARKER_LIFETIME_MS = 1300;
export function useQrDetection(enabled: boolean) {
  const [rect, setRect] = useState<QrMarkerRect | null>(null);
  const size = useRef({ width: 0, height: 0 });
  const current = useRef(enabled); current.current = enabled;
  const focused = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const epoch = useRef(0);
  const clear = useCallback(() => {
    epoch.current++;
    if (timer.current !== undefined) clearTimeout(timer.current);
    timer.current = undefined; setRect(null);
  }, []);
  useFocusEffect(useCallback(() => {
    focused.current = true;
    return () => { focused.current = false; clear(); };
  }, [clear]));
  useEffect(() => {
    if (!enabled) clear();
    const sub = AppState.addEventListener('change', state => { if (state !== 'active') clear(); });
    return () => { sub.remove(); clear(); };
  }, [enabled, clear]);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    size.current = { width, height }; clear();
  }, [clear]);
  const detect = useCallback((event: unknown) => {
    if (!current.current || !focused.current || AppState.currentState !== 'active') return;
    const next = qrDetectionRect(event, size.current.width, size.current.height);
    clear();
    if (!next) return; // Never invent a location when the platform gives no geometry.
    setRect(next);
    const mine = epoch.current;
    timer.current = setTimeout(() => {
      if (mine !== epoch.current) return;
      timer.current = undefined; setRect(null);
    }, QR_MARKER_LIFETIME_MS);
  }, [clear]);
  return { rect, onLayout, detect };
}
