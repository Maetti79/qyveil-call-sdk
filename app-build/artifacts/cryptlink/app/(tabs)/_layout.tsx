import React from 'react';
import { useLanguage } from '@/providers/LanguageProvider';
import { Platform, StyleSheet, View } from 'react-native';
import { useColors, useThemeName } from '@/hooks/useColors';
import { Feather } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { isLiquidGlassAvailable } from 'expo-glass-effect';
import { Tabs } from 'expo-router';
import { NativeTabs } from 'expo-router/unstable-native-tabs';
import { SymbolView } from 'expo-symbols';
import { ConversationTabsProvider, useConversationTabs } from '@/providers/ConversationTabsProvider';
import { useWalletAvailability } from '@/hooks/useWalletAvailability';

// IMPORTANT: iOS 26 uses NativeTabs for native tabs with liquid glass support.
// NativeTabs intentionally does NOT use custom design tokens — liquid glass
// is a system-level appearance provided by iOS and cannot be overridden.
// Custom brand colors are applied only on the ClassicTabLayout path (older iOS / Android / web).
function NativeTabLayout() {
  const wallet = useWalletAvailability();
  const { t } = useLanguage();
  const { hidden } = useConversationTabs();
  const colors = useColors();
  return (
    <NativeTabs hidden={hidden} tintColor={colors.icon}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Icon
          sf={{ default: 'bubble.left.and.bubble.right', selected: 'bubble.left.and.bubble.right.fill' }}
        />
        <NativeTabs.Trigger.Label>{t('Verbindungen')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="wallet" hidden={!wallet}>
        <NativeTabs.Trigger.Icon sf={{ default: 'wallet.bifold', selected: 'wallet.bifold.fill' }} />
        <NativeTabs.Trigger.Label>Wallet</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="settings">
        <NativeTabs.Trigger.Icon sf={{ default: 'gearshape', selected: 'gearshape.fill' }} />
        <NativeTabs.Trigger.Label>{t('Einstellungen')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}

function ClassicTabLayout() {
  const wallet = useWalletAvailability();
  const { t } = useLanguage();
  const { hidden } = useConversationTabs();
  const colors = useColors();
  const isDark = useThemeName() === 'navy';
  const isIOS = Platform.OS === 'ios';
  const isWeb = Platform.OS === 'web';

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.icon,
        tabBarInactiveTintColor: colors.mutedForeground,
        headerShown: false,
        tabBarStyle: {
          display: hidden ? 'none' : 'flex',
          position: 'absolute',
          backgroundColor: isIOS ? 'transparent' : colors.background,
          borderTopWidth: isWeb ? 1 : 0,
          borderTopColor: colors.border,
          elevation: 0,
          ...(isWeb ? { height: 84 } : {}),
        },
        tabBarBackground: () =>
          isIOS ? (
            <BlurView
              intensity={100}
              tint={isDark ? 'dark' : 'light'}
              style={StyleSheet.absoluteFill}
            />
          ) : isWeb ? (
            <View
              style={[
                StyleSheet.absoluteFill,
                { backgroundColor: colors.background },
              ]}
            />
          ) : null,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t('Verbindungen'),
          tabBarIcon: ({ color }) =>
            isIOS ? (
              <SymbolView name="bubble.left.and.bubble.right" tintColor={color} size={24} />
            ) : (
              <Feather name="message-circle" size={22} color={color} />
            ),
        }}
      />
      <Tabs.Screen name="wallet" options={{
        title: 'Wallet',
        href: wallet ? '/(tabs)/wallet' : null,
        tabBarIcon: ({ color }) => isIOS ? <SymbolView name="wallet.bifold" tintColor={color} size={24} /> : <Feather name="credit-card" size={22} color={color} />,
      }} />
      <Tabs.Screen name="settings" options={{
        title: t('Einstellungen'),
        tabBarIcon: ({ color }) => isIOS ? <SymbolView name="gearshape" tintColor={color} size={24} /> : <Feather name="settings" size={22} color={color} />,
      }} />
    </Tabs>
  );
}

export default function TabLayout() {
  return <ConversationTabsProvider>
    {isLiquidGlassAvailable() ? <NativeTabLayout /> : <ClassicTabLayout />}
  </ConversationTabsProvider>;
}
