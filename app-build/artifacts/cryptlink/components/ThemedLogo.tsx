import React from 'react';
import { Image, Platform } from 'react-native';
import { useThemeName } from '@/hooks/useColors';

// Supplied raster brand art (cleaned by scripts/prepare-logos.mjs).
const LOGOS = {
  navy: require('@/assets/images/logo-navy.png'),
  sand: require('@/assets/images/logo-sand.png'),
};

// Login-only shield art (cleaned by scripts/prepare-login-logos.mjs).
const LOGIN_LOGOS = {
  navy: require('@/assets/images/login-logo-navy.png'),
  sand: require('@/assets/images/login-logo-sand.png'),
};

export function ThemedLogo({ size, radius = 0, variant = 'app' }: { size: number; radius?: number; variant?: 'app' | 'login' }) {
  const theme = useThemeName();
  const set = variant === 'login' ? LOGIN_LOGOS : LOGOS;
  return <Image
    source={theme === 'sand' ? set.sand : set.navy}
    style={{ width: size, height: size, borderRadius: radius }}
    resizeMode="contain"
    accessibilityLabel="Qyveil"
    accessible={Platform.OS === 'web' ? undefined : true}
    accessibilityRole="image"
  />;
}
