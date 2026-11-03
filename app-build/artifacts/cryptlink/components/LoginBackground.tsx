import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { useThemeName } from '@/hooks/useColors';

// Decorative login-only backgrounds (supplied art, converted to bundled JPEGs).
const BACKGROUNDS = {
  navy: require('@/assets/images/login-navy.jpg'),
  sand: require('@/assets/images/login-sand.jpg'),
};

export function LoginBackground() {
  const theme = useThemeName();
  return <View pointerEvents="none" style={StyleSheet.absoluteFill} accessible={false}
    importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
    <Image source={theme === 'sand' ? BACKGROUNDS.sand : BACKGROUNDS.navy} style={[StyleSheet.absoluteFill, { width: '100%', height: '100%' }]}
      resizeMode="cover" accessible={false} />
  </View>;
}
