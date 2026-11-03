import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useLanguage } from '@/providers/LanguageProvider';
import { useVault } from '@/providers/VaultProvider';
import { useColors } from '@/hooks/useColors';
import { useCapturePreference } from '@/hooks/useScreenCaptureProtection';
import { capturePreferences } from '@/lib/capture-preferences';
import { callPreferences } from '@/lib/live-calls/preferences';
import { pairingPreferences } from '@/lib/pairing-preferences';
import { securityProfiles, useSecurityProfile } from '@/lib/security-profile';
import { type SecurityProfile } from '@/lib/security-profile-policy';
import { transferPreferences } from '@/lib/transfer-preferences';
import { AppText, Card, Notice } from './ui';

export function SecurityProfileSettings() {
  const { language } = useLanguage(), c = useColors(), vault = useVault();
  const t = (de: string, en: string) => language === 'en' ? en : de;
  const profile = useSecurityProfile(), capture = useCapturePreference();
  const [busy, setBusy] = useState(false), [error, setError] = useState(false);
  const choose = async (next: SecurityProfile) => {
    if (busy || profile.busy || !vault.ready) return;
    setBusy(true); setError(false);
    try {
      const previousCalls = await callPreferences.load();
      await securityProfiles.select(next, async () => {
        if (next !== 'experimental') {
          await capturePreferences.initialize();
          if (!capturePreferences.snapshot().enabled) await capturePreferences.setEnabled(true);
          if (!capturePreferences.protectedReadsAllowed()) throw Error('Screen protection not ready');
        }
        // Reopening an option never enables it: clear risky opt-ins before publishing the profile.
        await vault.saveSettings({
          remotePairingPrototype: false,
          stellarWallet: false,
          ...(next === 'paranoid' ? {
            pairing: { ...pairingPreferences(vault.settings.pairing), qr: true },
            transfers: { ...transferPreferences(vault.settings.transfers), audio: false },
          } : {}),
        });
        await callPreferences.save(next === 'paranoid' ? { audio: false, video: false } : previousCalls);
      });
    } catch { setError(true); }
    finally { setBusy(false); }
  };
  const options: { id: SecurityProfile; label: string; detail: string }[] = [
    { id: 'paranoid', label: 'Paranoid', detail: t('Vor Ort koppeln. Nur Text.', 'Pair in person. Text only.') },
    { id: 'secure', label: 'Secure', detail: t('Alle Medien. Kein Rendezvous Code. Aufnahmeschutz an.', 'All media. No Rendezvous Code. Capture protection on.') },
    { id: 'experimental', label: t('Experimentell', 'Experimental'), detail: t('Zusätzliche Optionen einzeln aktivieren.', 'Enable additional options individually.') },
  ];
  return <Card>
    <AppText literal variant="label">{t('Sicherheitsprofil', 'Security profile')}</AppText>
    <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t(
      'Steuert verfügbare Einstellungen. Die Verschlüsselung bleibt gleich.',
      'Controls available settings. Encryption stays the same.')}</AppText>
    {options.map(option => {
      const selected = profile.profile === option.id;
      return <Pressable key={option.id} testID={`security-profile-${option.id}`} accessibilityRole="radio"
        accessibilityLabel={`${option.label}. ${option.detail}`} accessibilityState={{ checked: selected }}
        disabled={busy || profile.busy || !profile.ready || !vault.ready || capture.busy || selected}
        onPress={() => void choose(option.id)}
        style={({ pressed }) => ({ minHeight: 72, padding: 14, borderWidth: 1, borderRadius: 16,
          borderColor: selected ? c.primary : c.border, backgroundColor: c.secondary,
          flexDirection: 'row', alignItems: 'center', gap: 12, opacity: pressed ? .7 : 1 })}>
        <Feather name={selected ? 'check-circle' : 'circle'} size={22} color={selected ? c.primary : c.mutedForeground} />
        <View style={{ flex: 1, gap: 4 }}>
          <AppText literal variant="label">{option.label}</AppText>
          <AppText literal variant="small" style={{ color: c.mutedForeground }}>{option.detail}</AppText>
        </View>
      </Pressable>;
    })}
    {(error || profile.error) && <Notice error>{t(
      'Profil nicht geändert. Schutz oder Speicherung konnte nicht bestätigt werden. Bereits aktivierte Schutzmaßnahmen bleiben bestehen.',
      'Profile not changed. Protection or storage could not be confirmed. Safeguards already applied remain in place.')}</Notice>}
  </Card>;
}
