import React, { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, AppState, Modal, PanResponder, Platform, Pressable, ScrollView, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { AppText, Card, type Tone } from '@/components/ui';

export type MessageActions = ReactNode | ((info: ReactNode) => ReactNode);
const ActionMenu = createContext<(() => void) | null>(null);
export function TappableMessageCard({ receipt, visible, busy, english, tone, onToggle, children, actions, onInfo, infoVisible, onCopy, transferActions, exportAction, interactiveContent = false }: {
  receipt: string; visible: boolean; busy: boolean; english: boolean; tone?: Tone;
  onToggle: () => void; children: ReactNode; actions?: MessageActions; onInfo?: () => void; infoVisible?: boolean; onCopy?: () => void; transferActions?: ReactNode; exportAction?: ReactNode;
  interactiveContent?: boolean;
}) {
  const c = useColors();
  const [menu, setMenu] = useState(false);
  const dragX = useRef(new Animated.Value(0)).current;
  const reduceMotion = useRef(false);
  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (mounted) reduceMotion.current = value; }).catch(() => {});
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', value => { reduceMotion.current = value; });
    return () => { mounted = false; subscription.remove(); dragX.stopAnimation(); };
  }, [dragX]);
  const suppressTapUntil = useRef(0);
  const allowed = !busy;
  useEffect(() => { setMenu(false); }, [visible]);
  const openMenu = () => { if (allowed) { suppressTapUntil.current = Date.now() + 400; setMenu(true); } };
  const toggle = () => { if (Date.now() >= suppressTapUntil.current) onToggle(); };
  useEffect(() => {
    if (!allowed) { setMenu(false); dragX.stopAnimation(); dragX.setValue(0); }
  }, [allowed, dragX]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') { setMenu(false); dragX.stopAnimation(); dragX.setValue(0); }
    });
    return () => sub.remove();
  }, []);
  const pan = useMemo(() => {
    const settle = () => {
      dragX.stopAnimation();
      if (reduceMotion.current) dragX.setValue(0);
      else Animated.spring(dragX, {
        toValue: 0, stiffness: 280, damping: 28, mass: 0.7,
        overshootClamping: true, useNativeDriver: Platform.OS !== 'web',
      }).start();
    };
    return PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_event, gesture) =>
      gesture.dx < -12 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.5,
    onPanResponderGrant: () => { dragX.stopAnimation(); },
    onPanResponderMove: (_event, gesture) => {
      // Resist the pull and cap movement; never drag into the opposite direction.
      dragX.setValue(-Math.min(48, Math.max(0, -gesture.dx) * 0.45));
    },
    onPanResponderRelease: (_event, gesture) => {
      suppressTapUntil.current = Date.now() + 400;
      settle();
      if (allowed && gesture.dx < -40 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.5) setMenu(true);
    },
    onPanResponderTerminate: () => { suppressTapUntil.current = Date.now() + 400; settle(); },
  }); }, [allowed, dragX]);
  const shortID = receipt.length > 8 ? `${receipt.slice(0, 4)}...${receipt.slice(-4)}` : receipt;
  const label = visible
    ? (english ? 'Hide message' : 'Nachricht verbergen')
    : (english ? 'Decrypt message' : 'Nachricht entschlüsseln');
  const info = onInfo ? <MessageCardIcon icon="info" testID="message-reader-info"
    label={english ? 'Message information' : 'Nachrichteninformationen'} expanded={!!infoVisible} onPress={onInfo} /> : null;
  return <View {...pan.panHandlers}>
    <Animated.View testID="message-reader-drag" style={{ transform: [{ translateX: dragX }] }}>
    <Pressable testID="message-reader-card" accessible={false} focusable={false}
    disabled={busy} onPress={interactiveContent ? undefined : toggle} onLongPress={interactiveContent ? undefined : openMenu}
    style={({ pressed }) => ({ opacity: pressed && !interactiveContent ? 0.8 : 1 })}>
    <Card tone={tone ?? 'send'} style={{ paddingTop: 5, paddingBottom: visible ? 14 : 5, paddingHorizontal: 20, gap: visible ? 4 : 12 }}>
      {/* Keep the native plaintext accessible independently, without copying it
          into a JavaScript accessibility label or grouping it into a button. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Pressable testID="message-reader-menu" accessibilityRole="button"
        accessibilityLabel={english ? 'Message actions' : 'Nachrichtenaktionen'}
        accessibilityState={{ expanded: menu, disabled: busy }} disabled={busy}
        onPress={event => { event.stopPropagation(); openMenu(); }}
        style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', marginLeft: -12 }}>
        <Feather name="more-horizontal" size={20} color={tone === 'receive' ? c.receive : c.primary} />
      </Pressable>
      <Pressable testID="message-reader-toggle" accessibilityRole="button" accessibilityLabel={label}
        accessibilityState={{ expanded: visible, busy, disabled: busy }}
        accessibilityHint={allowed ? (english ? 'Swipe left or hold for message actions.' : 'Für Nachrichtenaktionen nach links wischen oder gedrückt halten.') : undefined}
        accessibilityActions={allowed ? [{ name: 'messageActions', label: english ? 'Message actions' : 'Nachrichtenaktionen' }] : []}
        onAccessibilityAction={event => { if (event.nativeEvent.actionName === 'messageActions') openMenu(); }}
        style={{ flex: 1, minWidth: 0, minHeight: 44, justifyContent: 'center' }}
        disabled={busy} onLongPress={openMenu} onPress={event => { event.stopPropagation(); toggle(); }}>
        <AppText variant="small" literal numberOfLines={1}>{`${visible ? (english ? 'Message' : 'Nachricht') : (english ? 'Encrypted message' : 'Verschlüsselte Nachricht')} ${shortID}`}</AppText>
        {busy && <ActivityIndicator color={tone === 'receive' ? c.receive : c.primary} />}
      </Pressable>
      </View>
      {children}
    </Card>
  </Pressable>
  </Animated.View>
  {menu && allowed && <Modal visible transparent animationType="fade" onRequestClose={() => setMenu(false)}>
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, backgroundColor: c.background + 'DD' }}>
      <Pressable testID="message-actions-backdrop" accessibilityLabel={english ? 'Close menu' : 'Menü schließen'}
        onPress={() => setMenu(false)} style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 }} />
      <View accessibilityViewIsModal testID="message-actions-menu" style={{ width: '100%', maxWidth: 380, maxHeight: '90%', backgroundColor: c.card, borderWidth: 1, borderColor: c.border, borderRadius: 18, padding: 18, gap: 10 }}>
        <AppText literal variant="label">{english ? 'Message actions' : 'Nachrichtenaktionen'}</AppText>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 12 }}>
        {transferActions}
        {visible ? <>
        <ActionMenu.Provider value={() => setMenu(false)}>
          {exportAction}
          {onCopy && <MessageCardIcon icon="copy" testID="message-reader-copy" label={english ? 'Copy message text' : 'Nachrichtentext kopieren'} onPress={onCopy} />}
          {typeof actions === 'function' ? actions(info) : <>{info}{actions}</>}
        </ActionMenu.Provider>
        </> : <AppText literal variant="small">{english ? 'Open the message for information, plaintext copy and delete actions.' : 'Nachricht öffnen für Informationen, Klartext kopieren und Löschen.'}</AppText>}
        </ScrollView>
        <Pressable testID="message-actions-close" accessibilityRole="button" onPress={() => setMenu(false)} style={{ minHeight: 48, justifyContent: 'center', alignItems: 'center', borderRadius: 14, backgroundColor: c.secondary }}>
          <AppText literal>{english ? 'Close' : 'Schließen'}</AppText>
        </Pressable>
      </View>
    </View>
  </Modal>}
  </View>;
}

export function MessageCardIcon({ icon, label, danger, disabled, testID, onPress, expanded }: {
  icon: 'share-2' | 'trash-2' | 'info' | 'copy'; label: string; danger?: boolean; disabled?: boolean; expanded?: boolean;
  testID: string; onPress: () => void;
}) {
  const c = useColors();
  const closeMenu = useContext(ActionMenu);
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label}
    accessibilityState={{ disabled: !!disabled, ...(expanded === undefined ? {} : { expanded }) }} disabled={disabled}
    onPress={event => { event.stopPropagation(); closeMenu?.(); onPress(); }}
    style={({ pressed }) => ({ minWidth: 44, minHeight: 44, flexDirection: 'row', gap: 12, alignItems: 'center', justifyContent: closeMenu ? 'flex-start' : 'center',
      opacity: disabled ? 0.4 : pressed ? 0.7 : 1 })}>
    <Feather name={icon} size={18} color={danger ? c.destructive : c.foreground} />
    {closeMenu && <AppText literal style={{ flex: 1, color: danger ? c.destructive : c.foreground }}>{label}</AppText>}
  </Pressable>;
}
