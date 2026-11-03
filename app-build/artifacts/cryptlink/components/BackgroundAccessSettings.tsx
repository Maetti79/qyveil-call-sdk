import React, { useState } from 'react';
import { Switch, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useLanguage } from '@/providers/LanguageProvider';
import { backgroundAccess, useBackgroundAccess } from '@/lib/background-access';
import { securityProfiles } from '@/lib/security-profile';
import { Action, AppText, Notice } from './ui';

export function BackgroundAccessSettings() {
  const c = useColors();
  const { language } = useLanguage();
  const en = language === 'en';
  const state = useBackgroundAccess();
  const [failed, setFailed] = useState(false);
  async function retry() {
    try {
      await Promise.all([securityProfiles.load(), backgroundAccess.load()]);
      setFailed(false);
    } catch { setFailed(true); }
  }
  return <View style={{ gap: 12 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
      <AppText literal style={{ flex: 1 }}>{en ? 'Background access' : 'Hintergrundfreigabe'}</AppText>
      <Switch testID="background-access-toggle" accessibilityLabel={en ? 'Background access' : 'Hintergrundfreigabe'}
        value={state.enabled} disabled={!state.ready || state.busy || !state.allowed}
        trackColor={{ false: c.border, true: c.primary }}
        onValueChange={value => {
          setFailed(false);
          void backgroundAccess.setEnabled(value).catch(() => setFailed(true));
        }} />
    </View>
    {(state.error || failed) && <>
      <Notice error>{en ? 'Background preference could not be verified or saved.' : 'Hintergrundeinstellung konnte nicht geprüft oder gespeichert werden.'}</Notice>
      <Action secondary label={en ? 'Retry' : 'Erneut versuchen'} onPress={() => void retry()} />
    </>}
  </View>;
}
