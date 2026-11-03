import React, { type ReactNode } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View, type TextProps } from 'react-native';
import { ThemedLogo } from '@/components/ThemedLogo';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { lockMessages } from '@/lib/guard';
import { tokens } from '@/constants/colors';
import { textStyles } from '@/constants/typography';
export { textStyles } from '@/constants/typography';
import { useLanguage } from '@/providers/LanguageProvider';
import { MaterialLayer, MaterialScope, useMaterial } from '@/components/Material';
// Display voice: monospace for brand/titles/labels only. Body and message text use the native system font.
const sans = textStyles.body.fontFamily;
const SettingsTextContext = React.createContext(false);
const settingsText = StyleSheet.create({
  title: { ...textStyles.title, fontFamily: sans },
  label: { ...textStyles.label, fontFamily: sans },
  body: textStyles.body,
  small: textStyles.small,
});
export function SettingsTypography({ children }: { children: ReactNode }) {
  return <SettingsTextContext.Provider value>{children}</SettingsTextContext.Provider>;
}

export function AppText({ children, style, variant = 'body', literal = false, ...props }: TextProps & { literal?: boolean; variant?: 'body' | 'title' | 'label' | 'small' }) {
  const c = useColors();
  const { t } = useLanguage();
  const settings = React.useContext(SettingsTextContext);
  const localize = (node: ReactNode): ReactNode => typeof node === 'string' ? t(node) : Array.isArray(node) ? node.map(localize) : node;
  return <Text {...props} style={[textStyles[variant], { color: settings && variant === 'small' ? c.mutedForeground : c.foreground }, style,
    settings && [settingsText[variant], { fontFamily: sans }]]}>{literal ? children : localize(children)}</Text>;
}
export type Tone = 'send' | 'receive';
export function Action({ label, icon, onPress, busy, disabled, secondary, danger, testID, tone }: {
  label: string; icon?: React.ComponentProps<typeof Feather>['name']; onPress: () => void;
  busy?: boolean; disabled?: boolean; secondary?: boolean; danger?: boolean; testID?: string; tone?: Tone;
}) {
  const c = useColors(); const rx = tone === 'receive' && !danger; const material = useMaterial();
  const color = secondary ? (danger ? c.destructive : c.foreground) : danger ? c.destructiveForeground : rx ? c.receiveForeground : c.primaryForeground;
  const { t } = useLanguage();
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={t(label)}
    accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy }}
    disabled={disabled || busy} onPress={() => {
      if (Platform.OS !== 'web') void Haptics.selectionAsync().catch(() => undefined);
      onPress();
    }}
    style={({ pressed }) => [styles.action, { backgroundColor: secondary ? (rx ? c.receiveSecondary : c.secondary) : danger ? c.destructive : rx ? c.receive : c.primary, ...(rx && secondary ? { borderWidth: 1, borderColor: c.receiveBorder } : {}), opacity: disabled ? .38 : busy ? .8 : pressed ? .75 : 1, transform: [{ scale: pressed ? .985 : 1 }] }]}>
    {material && <MaterialLayer kind="action" radius={tokens.radius.md + 2} testID="material-action" />}
    {busy ? <ActivityIndicator color={color} /> : <>{icon && <Feather name={icon} size={tokens.icon.md - 2} color={color} />}<AppText style={{ color, fontWeight: '600', flexShrink: 1, textAlign: 'center' }}>{label}</AppText></>}
  </Pressable>;
}
export function IconAction({ icon, label, onPress }: { icon: React.ComponentProps<typeof Feather>['name']; label: string; onPress: () => void }) {
  const c = useColors();
  const { t } = useLanguage();
  return <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={t(label)} hitSlop={6}
    style={({ pressed }) => ({ minWidth: tokens.touch.min, minHeight: tokens.touch.min, alignItems: 'center', justifyContent: 'center', borderRadius: tokens.radius.pill, opacity: pressed ? .5 : 1 })}><Feather name={icon} size={tokens.icon.md} color={c.icon} /></Pressable>;
}
export function Screen({ children, title, back = false, right, bottom = true, literalTitle = false, material = false, background }: { children: ReactNode; background?: ReactNode; title?: string; back?: boolean; right?: ReactNode; bottom?: boolean; literalTitle?: boolean; material?: boolean }) {
  const c = useColors(); const insets = useSafeAreaInsets();
  return <View style={{ flex: 1, backgroundColor: c.background, paddingTop: Platform.OS === 'web' ? 67 : insets.top, paddingBottom: bottom ? (Platform.OS === 'web' ? 34 : insets.bottom) : 0 }}>
    {background ?? (material && <MaterialLayer kind="screen" testID="material-screen" />)}
    <MaterialScope enabled={material}>
    {title && <View style={styles.header}>{back ? <IconAction icon="arrow-left" label="Zurück" onPress={() => void lockMessages().then(() => router.canGoBack() ? router.back() : router.replace('/'))} /> : <ThemedLogo size={32} />}
      <AppText literal={literalTitle} variant="label" numberOfLines={1} accessibilityRole="header" style={{ flex: 1, color: c.primary }}>{title}</AppText>{right}</View>}
    {children}
    </MaterialScope>
  </View>;
}
export function Card({ children, style, tone }: { children: ReactNode; style?: object; tone?: Tone }) {
  const c = useColors(); const rx = tone === 'receive'; const tx = tone === 'send'; const material = useMaterial();
  return <View style={[styles.card, { backgroundColor: rx ? c.receiveSurface : tx ? c.sendSurface : c.card, borderColor: rx ? c.receiveBorder : tx ? c.sendBorder : c.border }, style]}>
    {material && <MaterialLayer kind="surface" radius={tokens.radius.lg - 1} testID="material-card" />}{children}</View>;
}
export function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  const c = useColors();
  return <View style={[styles.notice, { backgroundColor: error ? c.dangerSurface : c.secondary }]}>
    <Feather name={error ? 'alert-circle' : 'shield'} size={17} color={error ? c.destructive : c.primary} />
    <AppText variant="small" style={{ flex: 1, color: error ? c.destructive : c.mutedForeground }}>{children}</AppText>
  </View>;
}
export const layout = StyleSheet.create({
  page: { paddingHorizontal: tokens.space.xl - 2, paddingBottom: 28, gap: tokens.space.lg },
  input: { ...textStyles.body, borderWidth: 1, borderRadius: tokens.radius.md, paddingHorizontal: tokens.space.lg, paddingVertical: 14, minHeight: tokens.touch.button },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  gap: { gap: 12 },
});
const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, minHeight: 56, paddingVertical: 6, gap: 10 },
  action: { minHeight: tokens.touch.button, borderRadius: tokens.radius.md + 2, paddingHorizontal: 20, paddingVertical: 14, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 10 },
  card: { padding: 18, borderRadius: tokens.radius.lg, borderWidth: 1, gap: 12 },
  notice: { padding: 14, borderRadius: tokens.radius.md, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
});