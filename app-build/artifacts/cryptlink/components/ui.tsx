import React, { type ReactNode } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, StyleSheet, Text, View, type TextProps } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { lockMessages } from '@/lib/guard';
import { useLanguage } from '@/providers/LanguageProvider';
const mono = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });

export function AppText({ children, style, variant = 'body', literal = false, ...props }: TextProps & { literal?: boolean; variant?: 'body' | 'title' | 'label' | 'small' }) {
  const c = useColors();
  const { t } = useLanguage();
  const localize = (node: ReactNode): ReactNode => typeof node === 'string' ? t(node) : Array.isArray(node) ? node.map(localize) : node;
  return <Text {...props} style={[textStyles[variant], { color: c.foreground }, style]}>{literal ? children : localize(children)}</Text>;
}
export type Tone = 'send' | 'receive';
export function Action({ label, icon, onPress, busy, disabled, secondary, danger, testID, tone }: {
  label: string; icon?: React.ComponentProps<typeof Feather>['name']; onPress: () => void;
  busy?: boolean; disabled?: boolean; secondary?: boolean; danger?: boolean; testID?: string; tone?: Tone;
}) {
  const c = useColors(); const rx = tone === 'receive' && !danger;
  const color = secondary ? (danger ? c.destructive : c.foreground) : danger ? c.destructiveForeground : rx ? c.receiveForeground : c.primaryForeground;
  const { t } = useLanguage();
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={t(label)}
    disabled={disabled || busy} onPress={() => {
      if (Platform.OS !== 'web') void Haptics.selectionAsync().catch(() => undefined);
      onPress();
    }}
    style={({ pressed }) => [styles.action, { backgroundColor: secondary ? (rx ? c.receiveSecondary : c.secondary) : danger ? c.destructive : rx ? c.receive : c.primary, ...(rx && secondary ? { borderWidth: 1, borderColor: c.receiveBorder } : {}), opacity: disabled ? .4 : pressed ? .75 : 1 }]}>
    {busy ? <ActivityIndicator color={color} /> : <>{icon && <Feather name={icon} size={18} color={color} />}<AppText style={{ color, fontWeight: '600', flexShrink: 1, textAlign: 'center' }}>{label}</AppText></>}
  </Pressable>;
}
export function IconAction({ icon, label, onPress }: { icon: React.ComponentProps<typeof Feather>['name']; label: string; onPress: () => void }) {
  const c = useColors();
  const { t } = useLanguage();
  return <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={t(label)} hitSlop={10}
    style={({ pressed }) => ({ padding: 8, opacity: pressed ? .5 : 1 })}><Feather name={icon} size={23} color={c.foreground} /></Pressable>;
}
export function Screen({ children, title, back = false, right, bottom = true, literalTitle = false }: { children: ReactNode; title?: string; back?: boolean; right?: ReactNode; bottom?: boolean; literalTitle?: boolean }) {
  const c = useColors(); const insets = useSafeAreaInsets();
  return <View style={{ flex: 1, backgroundColor: c.background, paddingTop: Platform.OS === 'web' ? 67 : insets.top, paddingBottom: bottom ? (Platform.OS === 'web' ? 34 : insets.bottom) : 0 }}>
    {title && <View style={styles.header}>{back ? <IconAction icon="arrow-left" label="Zurück" onPress={() => void lockMessages().then(() => router.canGoBack() ? router.back() : router.replace('/'))} /> : <Image source={require('../assets/images/icon.png')} style={{ width: 36, height: 36 }} resizeMode="contain" accessibilityLabel="Qyveil" />}
      <AppText literal={literalTitle} variant="label" style={{ flex: 1 }}>{title}</AppText>{right}</View>}
    {children}
  </View>;
}
export function Card({ children, style, tone }: { children: ReactNode; style?: object; tone?: Tone }) {
  const c = useColors(); const rx = tone === 'receive';
  return <View style={[styles.card, { backgroundColor: rx ? c.receiveSurface : c.card, borderColor: rx ? c.receiveBorder : c.border }, style]}>{children}</View>;
}
export function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  const c = useColors();
  return <View style={[styles.notice, { backgroundColor: error ? c.dangerSurface : c.secondary }]}>
    <Feather name={error ? 'alert-circle' : 'shield'} size={17} color={error ? c.destructive : c.primary} />
    <AppText variant="small" style={{ flex: 1, color: error ? c.destructive : c.mutedForeground }}>{children}</AppText>
  </View>;
}
export const layout = StyleSheet.create({
  page: { paddingHorizontal: 22, paddingBottom: 28, gap: 18 },
  input: { borderWidth: 1, borderRadius: 8, padding: 15, fontFamily: mono, fontSize: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  gap: { gap: 12 },
});
const textStyles = StyleSheet.create({
  body: { fontFamily: mono, fontSize: 15, lineHeight: 22 },
  title: { fontFamily: mono, fontWeight: '600', fontSize: 28, lineHeight: 36, letterSpacing: -.8 },
  label: { fontFamily: mono, fontWeight: '600', fontSize: 16, lineHeight: 22 },
  small: { fontFamily: mono, fontSize: 12, lineHeight: 18 },
});
const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 15, gap: 12 },
  action: { minHeight: 52, borderRadius: 14, paddingHorizontal: 18, paddingVertical: 14, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 10 },
  card: { padding: 20, borderRadius: 20, borderWidth: 1, gap: 12 },
  notice: { padding: 14, borderRadius: 12, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
});