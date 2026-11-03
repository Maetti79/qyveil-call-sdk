import React from 'react';
import { View } from 'react-native';
import { AppText } from '@/components/ui';
import { useColors } from '@/hooks/useColors';

export default function QrQualificationRoute() {
  const c = useColors();
  if (!__DEV__) {
    return (
      <View style={{ flex: 1, backgroundColor: c.background, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <AppText>Nicht verfügbar</AppText>
      </View>
    );
  }
  // Metro eliminates this branch from release builds; no live product entry.
  const { MultipartQrLab } = require('@/components/qualification/MultipartQrLab') as
    typeof import('@/components/qualification/MultipartQrLab');
  return <MultipartQrLab />;
}
