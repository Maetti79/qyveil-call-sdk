import React, { useState } from 'react';
import { Switch, View } from 'react-native';
import { useVault } from '@/providers/VaultProvider';
import { useLanguage } from '@/providers/LanguageProvider';
import { useColors } from '@/hooks/useColors';
import { AppText, Card, Notice } from '@/components/ui';
import { useSecurityProfile } from '@/lib/security-profile';

export function RemotePairingSettings({ embedded = false }: { embedded?: boolean }) {
  const vault = useVault(), c = useColors();
  const { language } = useLanguage(), t = (de: string, en: string) => language === 'en' ? en : de;
  const [busy, setBusy] = useState(false), [error, setError] = useState(false);
  const profile = useSecurityProfile();
  const enabled = profile.rules.remote && vault.settings.remotePairingPrototype === true;
  const Container = embedded ? View : Card;
  return <Container style={{ gap: 12 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <AppText literal variant={embedded ? 'body' : 'label'} style={{ flex: 1 }}>{t('Rendezvous Code', 'Rendezvous Code')}</AppText>
      <Switch testID="remote-pairing-toggle" value={enabled} disabled={busy || !vault.ready || !profile.rules.remote}
        accessibilityLabel={t('Rendezvous Code aktivieren', 'Enable Rendezvous Code')}
        trackColor={{ true: c.primary }} onValueChange={async value => {
          setBusy(true); setError(false);
          try { await vault.saveSettings({ remotePairingPrototype: value }); }
          catch { setError(true); }
          finally { setBusy(false); }
        }} />
    </View>
    {!profile.rules.remote && <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t(
      'Nur im Sicherheitsprofil „Experimentell“ verfügbar.', 'Available only in the Experimental security profile.')}</AppText>}
    {error && <Notice error>{t('Einstellung konnte nicht gespeichert werden.', 'Could not save the setting.')}</Notice>}
  </Container>;
}
