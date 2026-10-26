import React, { type ReactNode } from 'react';
import { ActivityIndicator, Image, View } from 'react-native';
import { AppText, Notice } from '@/components/ui';
import { useColors } from '@/hooks/useColors';
import { useLanguage } from '@/providers/LanguageProvider';
import type { CaptureProtectionState } from '@/hooks/useScreenCaptureProtection';

/** Do not mount PIN, contacts, composers or readers until native protection is ready. */
export function ScreenCaptureGate({ state, children }: { state: CaptureProtectionState; children: ReactNode }) {
  const c = useColors();
  const { language } = useLanguage();
  if (state === 'ready') return <>{children}</>;
  return <View testID="capture-protection-gate" style={{ flex: 1, backgroundColor: c.background, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 20 }}>
    <Image source={require('../assets/images/icon.png')} accessibilityLabel="Qyveil" style={{ width: 96, height: 96, borderRadius: 20 }} />
    <AppText literal variant="title">Qyveil</AppText>
    {state === 'pending' ? <ActivityIndicator color={c.primary} /> : <Notice error>
      {language === 'en'
        ? 'Screen protection is unavailable. Install the latest iPhone build and restart Qyveil.'
        : 'Bildschirmschutz ist nicht verfügbar. Installiere den aktuellen iPhone-Build und starte Qyveil neu.'}
    </Notice>}
  </View>;
}
