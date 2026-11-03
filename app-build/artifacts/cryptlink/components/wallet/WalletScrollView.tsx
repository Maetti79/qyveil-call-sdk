import React, { useEffect, useRef } from 'react';
import { ActivityIndicator, Platform, RefreshControl, ScrollView, View, type GestureResponderEvent } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useLanguage } from '@/providers/LanguageProvider';
import { layout } from '@/components/ui';

/** Native refresh control plus a touch fallback for the browser preview. */
export function WalletScrollView({ children, refreshing, enabled, onRefresh, bottomPad }: {
  children: React.ReactNode; refreshing: boolean; enabled: boolean; onRefresh: () => void; bottomPad: number;
}) {
  const c = useColors();
  const { language } = useLanguage(); const en = language === 'en';
  const top = useRef(true);
  const pull = useRef<{ x: number; y: number; armed: boolean } | null>(null);
  const running = useRef(false);
  useEffect(() => { if (!refreshing) running.current = false; }, [refreshing]);
  const refresh = () => {
    if (!enabled || refreshing || running.current) return;
    running.current = true;
    onRefresh();
  };
  const point = (e: GestureResponderEvent) => e.nativeEvent.touches.length === 1 ? e.nativeEvent.touches[0] : null;
  return <ScrollView testID="wallet-scroll" style={{ flex: 1 }} keyboardShouldPersistTaps="handled"
    showsVerticalScrollIndicator={false} alwaysBounceVertical
    contentContainerStyle={[layout.page, { flexGrow: 1, paddingBottom: bottomPad }]}
    refreshControl={Platform.OS !== 'web' ? <RefreshControl refreshing={refreshing} onRefresh={refresh}
      enabled={enabled} tintColor={c.primary} colors={[c.primary]} /> : undefined}
    accessibilityActions={[{ name: 'refresh', label: en ? 'Refresh wallet' : 'Wallet aktualisieren' }]}
    onAccessibilityAction={e => { if (e.nativeEvent.actionName === 'refresh') refresh(); }}
    scrollEventThrottle={16}
    onScroll={e => { top.current = e.nativeEvent.contentOffset.y <= 0; if (!top.current) pull.current = null; }}
    onTouchStart={Platform.OS === 'web' ? e => {
      const p = point(e);
      pull.current = p && top.current && enabled && !refreshing ? { x: p.pageX, y: p.pageY, armed: false } : null;
    } : undefined}
    onTouchMove={Platform.OS === 'web' ? e => {
      const p = point(e), start = pull.current;
      if (!p || !start) { pull.current = null; return; }
      if (Math.abs(p.pageX - start.x) > 40 || p.pageY < start.y) { pull.current = null; return; }
      start.armed = p.pageY - start.y >= 80;
    } : undefined}
    onTouchCancel={() => { pull.current = null; }}
    onTouchEnd={Platform.OS === 'web' ? () => {
      const armed = pull.current?.armed; pull.current = null;
      if (armed && top.current) refresh();
    } : undefined}>
    {Platform.OS === 'web' && refreshing && <View testID="wallet-refreshing" accessibilityRole="progressbar"
      accessibilityLabel={en ? 'Refreshing wallet' : 'Wallet wird aktualisiert'} style={{ alignItems: 'center', paddingVertical: 8 }}>
      <ActivityIndicator color={c.primary} />
    </View>}
    {children}
  </ScrollView>;
}
