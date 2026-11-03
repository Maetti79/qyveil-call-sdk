import React, { useState } from 'react';
import { Modal, Platform, Switch, View } from 'react-native';
import { useCapturePreference } from '@/hooks/useScreenCaptureProtection';
import { capturePreferences } from '@/lib/capture-preferences';
import { useLanguage } from '@/providers/LanguageProvider';
import { useColors } from '@/hooks/useColors';
import { Action, AppText, Card, Notice } from './ui';
import { useSecurityProfile } from '@/lib/security-profile';

export function CaptureProtectionSettings({ embedded = false }: { embedded?: boolean }) {
  const pref = useCapturePreference();
  const profile = useSecurityProfile();
  const c = useColors();
  const { language } = useLanguage();
  const t = (de: string, en: string) => language === 'en' ? en : de;
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState(false);
  const change = async (enabled: boolean) => {
    setError(false);
    try { await capturePreferences.setEnabled(enabled); setConfirm(false); }
    catch { setError(true); }
  };
  const Container = embedded ? View : Card;
  return <Container style={{ gap: 12 }}>
    {!embedded && <AppText literal variant="label">{t('Bildschirmschutz', 'Screen protection')}</AppText>}
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
      <AppText literal style={{ flex: 1 }}>{t('Bildschirmaufnahmen verhindern', 'Prevent screen captures')}</AppText>
      <Switch testID="capture-protection-toggle"
        accessibilityLabel={t('Bildschirmaufnahmen verhindern', 'Prevent screen captures')}
        value={pref.enabled} disabled={!pref.configurable || pref.busy || pref.state !== 'ready' || !profile.rules.captureException}
        trackColor={{ true: c.primary, false: c.secondary }}
        onValueChange={enabled => enabled ? void change(true) : setConfirm(true)} />
    </View>
    <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t(
      'Erforderlich zum Öffnen von Einmal- und passwortgeschützten Nachrichten.',
      'Required to open one-time and password-protected messages.')}</AppText>
    {!profile.rules.captureException && <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Nur im Profil „Experimentell“ abschaltbar.', 'Can only be disabled in the Experimental profile.')}</AppText>}
    {!pref.enabled && <Notice>{t('Bildschirmaufnahmen sind erlaubt. PIN-Sperre und Hintergrundabdeckung bleiben aktiv.',
      'Screen captures are allowed. PIN lock and background privacy cover remain active.')}</Notice>}
    {Platform.OS === 'web' && <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t(
      'Die native Aufnahmesperre gilt für die iPhone-App, nicht für die Browser-Entwicklungsvorschau.',
      'Native capture prevention applies to the iPhone app, not the browser development preview.')}</AppText>}
    {!pref.configurable && <Notice>{t('Für diesen Schalter ist ein neuer iPhone-Build erforderlich.',
      'This switch requires a new iPhone build.')}</Notice>}
    {error && <Notice error>{t('Die Änderung konnte nicht sicher bestätigt werden. Qyveil neu starten.',
      'The change could not be safely confirmed. Restart Qyveil.')}</Notice>}
    <Modal transparent visible={confirm} animationType="fade" onRequestClose={() => { if (!pref.busy) setConfirm(false); }}>
      <View style={{ flex: 1, backgroundColor: '#000B', justifyContent: 'center', padding: 24 }}>
        <View accessibilityViewIsModal style={{ width: '100%', maxWidth: 440, alignSelf: 'center', padding: 24,
          gap: 18, borderRadius: 24, backgroundColor: c.card, borderWidth: 1, borderColor: c.border }}>
          <AppText literal variant="label">{t('Bildschirmaufnahmen erlauben?', 'Allow screen captures?')}</AppText>
          <AppText literal>{t(
            'Normale Inhalte können aufgenommen und dauerhaft gespeichert werden. Einmal- und passwortgeschützte Nachrichten lassen sich erst wieder mit aktiviertem Schutz öffnen.',
            'Ordinary content can be captured and saved permanently. One-time and password-protected messages can only be opened after protection is enabled again.')}</AppText>
          <Action testID="confirm-allow-capture" label={t('Aufnahmen erlauben', 'Allow captures')} busy={pref.busy}
            disabled={pref.busy} onPress={() => void change(false)} />
          <Action label={t('Abbrechen', 'Cancel')} disabled={pref.busy} onPress={() => setConfirm(false)} />
        </View>
      </View>
    </Modal>
  </Container>;
}
