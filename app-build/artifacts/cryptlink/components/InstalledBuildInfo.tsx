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
      <AppText literal variant="small" style={{ color: c.mutedForeground }}>
        {info.version && info.build
          ? t('Aus der installierten nativen App, nicht aus der Projektkonfiguration. TestFlight-Herkunft separat bestätigen.',
            'From the installed native app, not the project configuration. Confirm TestFlight origin separately.')
          : t('Keine vollständige Buildzuordnung möglich. Fehlende Werte nicht aus der Projektkonfiguration ergänzen.',
            'Complete build attribution unavailable. Do not fill missing values from the project configuration.')}
      </AppText>
    </> : <AppText literal testID="installed-build-preview" variant="small" style={{ color: c.mutedForeground }}>
      {info.environment === 'web'
        ? t('Browser-Vorschau – keine native Qyveil-Buildnummer verfügbar. Kein iPhone-Buildnachweis.',
          'Browser preview – no native Qyveil build number available. Not iPhone build evidence.')
        : t('Expo Go – keine installierte native Qyveil-Buildnummer verfügbar. Kein TestFlight-Buildnachweis.',
          'Expo Go – no installed native Qyveil build number available. Not TestFlight build evidence.')}
    </AppText>}
  </Card>;
}
