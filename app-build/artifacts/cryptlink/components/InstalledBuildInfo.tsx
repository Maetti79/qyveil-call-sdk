import React from 'react';
import { AppText, Card } from '@/components/ui';
import { useColors } from '@/hooks/useColors';
import { useLanguage } from '@/providers/LanguageProvider';
import { getInstalledBuild } from '@/lib/installed-build';

export function InstalledBuildInfo() {
  const c = useColors();
  const { language } = useLanguage();
  const t = (de: string, en: string) => language === 'en' ? en : de;
  const info = getInstalledBuild();
  const unavailable = t('Nicht verfügbar', 'Unavailable');
  return <Card>
    <AppText literal variant="label">{t('Installierte App', 'Installed app')}</AppText>
    {info.environment === 'native' ? <>
      <AppText literal testID="installed-app-version">{t('App-Version', 'App version')}: {info.version ?? unavailable}</AppText>
      <AppText literal testID="installed-native-build">{t('Native Buildnummer', 'Native build number')}: {info.build ?? unavailable}</AppText>
      {(!info.version || !info.build) && <AppText literal variant="small" style={{ color: c.mutedForeground }}>
        {t('Keine vollständige Buildzuordnung möglich.', 'Complete build attribution unavailable.')}
      </AppText>}
    </> : <AppText literal testID="installed-build-preview" variant="small" style={{ color: c.mutedForeground }}>
      {info.environment === 'web'
        ? t('Browser-Vorschau · kein nativer iPhone-Build.', 'Browser preview · not a native iPhone build.')
        : t('Expo Go · kein installierter Qyveil-Build.', 'Expo Go · not an installed Qyveil build.')}
    </AppText>}
  </Card>;
}
