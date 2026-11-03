import React, { useEffect, useState } from 'react';
import { Appearance, Platform } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from '@expo-google-fonts/inter';
import { Slot, Stack, usePathname } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { VaultProvider } from '@/providers/VaultProvider';
import { AppLockProvider } from '@/providers/AppLockProvider';
// Development opens the app; published browser visitors keep the public site.
if (Platform.OS === 'web' && !__DEV__ && typeof window !== 'undefined' && window.location.pathname === '/') {
  window.location.replace(`/website${window.location.search}${window.location.hash}`);
}
import { LanguageProvider } from '@/providers/LanguageProvider';
import { useScreenCaptureProtection } from '@/hooks/useScreenCaptureProtection';
import { ScreenCaptureGate } from '@/components/ScreenCaptureGate';
import { useColors, useThemeName } from '@/hooks/useColors';
import { isThemeLoaded, loadTheme } from '@/lib/theme-store';
import { TransportInboxBridge } from '@/components/TransportInboxBridge';
import { LiveCallHost } from '@/components/LiveCallHost';
import { AutomaticPushSetup } from '@/components/AutomaticPushSetup';
import { AutomaticPullSetup } from '@/components/AutomaticPullSetup';

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

const queryClient = new QueryClient();

function RootLayoutNav() {
  const colors = useColors();
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="connect" />
      <Stack.Screen name="wallet-manage" />
      <Stack.Screen name="scan" />
      <Stack.Screen name="ratchet-lab" options={{ gestureEnabled: false }} />
      <Stack.Screen name="ratchet" options={{ gestureEnabled: false }} />
      <Stack.Screen name="import" />
      <Stack.Screen name="message" />
      <Stack.Screen name="chat/[id]" options={{ gestureEnabled: false }} />
    </Stack>
  );
}

export default function RootLayout() {
  const captureProtection = useScreenCaptureProtection();
  const isQrLab = usePathname() === '/qr-qualification';
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });

  const [themeReady, setThemeReady] = useState(isThemeLoaded());
  useEffect(() => { void loadTheme().finally(() => setThemeReady(true)); }, []);
  const theme = useThemeName();
  const barStyle = theme === 'sand' ? 'dark' : 'light';
  // Visual app-local override: native keyboards, menus and tab materials
  // must follow the selected design rather than the phone's appearance.
  useEffect(() => {
    if (Platform.OS === 'ios' && themeReady) {
      Appearance.setColorScheme(theme === 'sand' ? 'light' : 'dark');
    }
  }, [theme, themeReady]);

  useEffect(() => {
    if ((fontsLoaded || fontError) && themeReady) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError, themeReady]);

  if ((!fontsLoaded && !fontError) || !themeReady) return null;

  if (isQrLab) {
    // Isolated lab: no lock, vault, language or storage providers.
    return (
      <SafeAreaProvider>
        <ScreenCaptureGate state={captureProtection}>
        <StatusBar style="light" />
        <Slot />
        </ScreenCaptureGate>
      </SafeAreaProvider>
    );
  }

  return (
    <QueryClientProvider client={queryClient}>
    <SafeAreaProvider>
      <LanguageProvider><ScreenCaptureGate state={captureProtection}><ErrorBoundary>
          <GestureHandlerRootView>
            <KeyboardProvider>
              <AppLockProvider><VaultProvider>
                <StatusBar style={barStyle} />
                <TransportInboxBridge />
                <AutomaticPushSetup />
                <AutomaticPullSetup />
                <RootLayoutNav />
                <LiveCallHost />
              </VaultProvider></AppLockProvider>
            </KeyboardProvider>
          </GestureHandlerRootView>
      </ErrorBoundary></ScreenCaptureGate></LanguageProvider>
    </SafeAreaProvider>
    </QueryClientProvider>
  );
}
