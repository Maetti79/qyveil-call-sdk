import React, { type ReactNode, useState } from 'react';
import { Platform, View } from 'react-native';
import { KeyboardAvoidingView, useKeyboardState } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { isLiquidGlassAvailable } from 'expo-glass-effect';
import { KeyboardAwareScrollViewCompat } from '@/components/KeyboardAwareScrollViewCompat';
import { useColors } from '@/hooks/useColors';
import { useConversationTabs } from '@/providers/ConversationTabsProvider';

/** The composer is a sibling of the history, never a scrolling history item. */
export function ConversationDock({ children, composer, home = false }: {
  children: ReactNode; composer: ReactNode; home?: boolean;
}) {
  const c = useColors(), insets = useSafeAreaInsets();
  const keyboardVisible = useKeyboardState(state => state.isVisible);
  const [availableHeight, setAvailableHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  const pinned = !!composer;
  const { hidden: tabsHidden } = useConversationTabs();
  const nativeGlassTabs = home && !tabsHidden && Platform.OS === 'ios' && isLiquidGlassAvailable();
  const height = availableHeight > 0 && contentHeight > 0
    ? Math.min(contentHeight, availableHeight * .55) : undefined;
  return <KeyboardAvoidingView testID="pair-keyboard-layout" style={{ flex: 1, minHeight: 0 }}
    enabled={pinned && Platform.OS !== 'web'} behavior="padding" keyboardVerticalOffset={0}>
    <View testID="pair-conversation-layout" style={{ flex: 1, minHeight: 0 }}
      onLayout={event => setAvailableHeight(event.nativeEvent.layout.height)}>
      {children}
      {pinned && <View testID="pair-composer-dock" style={{
        height, maxHeight: '55%', flexShrink: 0, borderTopWidth: 1,
        borderTopColor: c.border, backgroundColor: c.background,
      }}>
        <KeyboardAwareScrollViewCompat testID="pair-composer-scroll"
          style={{ flex: 1 }} keyboardShouldPersistTaps="handled" bottomOffset={12}
          automaticallyAdjustKeyboardInsets={false}
          onContentSizeChange={(_width, nextHeight) => setContentHeight(nextHeight)}
          contentContainerStyle={{
            paddingHorizontal: 16, paddingTop: 10,
            // NativeTabs already handles its bottom clearance. Only the
            // absolute classic tab bar needs our extra spacer.
            paddingBottom: 12 + (keyboardVisible || nativeGlassTabs ? 0 : insets.bottom + (home && !tabsHidden ? 80 : 0)),
          }}>
          {composer}
        </KeyboardAwareScrollViewCompat>
      </View>}
    </View>
  </KeyboardAvoidingView>;
}
