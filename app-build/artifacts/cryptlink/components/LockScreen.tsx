import React, { useEffect, useState } from 'react';
import { AppState, Platform, Pressable, View } from 'react-native';
import { ThemedLogo } from '@/components/ThemedLogo';
import { LoginBackground } from './LoginBackground';
import { TextInput } from './LocalizedTextInput';
import { KeyboardAwareScrollViewCompat as ScrollView } from './KeyboardAwareScrollViewCompat';
import { AppText, Action, Card, Notice, Screen, layout } from './ui';
import { useColors } from '@/hooks/useColors';
import { validAppPin, validUnlockPin } from '@/lib/app-lock';
import { useLanguage } from '@/providers/LanguageProvider';

export function LockScreen({ loading, setup, busy, storageError, blockedUntil, unlock, reset, biometric, unlockBio }: {
  loading: boolean; setup: boolean; busy: boolean; storageError: string | null; blockedUntil: number;
  unlock: (pin: string, confirmation: string) => Promise<void>; reset: () => Promise<void>;
  biometric: boolean; unlockBio: () => Promise<void>;
}) {
  const c = useColors();
  const { language } = useLanguage();
  const [pin, setPin] = useState(''); const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [resetStep, setResetStep] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    const sub = AppState.addEventListener('change', state => { if (state !== 'active') { setPin(''); setConfirmation(''); } });
    return () => { clearInterval(timer); sub.remove(); };
  }, []);
  const run = async (work: () => Promise<void>) => {
    setError(null);
    try { await work(); setResetStep(false); }
    catch (e) { setError(e instanceof Error ? e.message : 'Die Aktion ist fehlgeschlagen.'); }
    finally { setPin(''); setConfirmation(''); }
  };
  return <Screen material background={<LoginBackground />}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={layout.page}>
    <View style={{ alignItems: 'center', paddingTop: 32, paddingBottom: 24 }}>
      <ThemedLogo size={128} variant="login" />
    </View>
    <AppText variant="title" style={{ textAlign: 'center' }} numberOfLines={!loading && !setup ? 1 : undefined}
      adjustsFontSizeToFit={!loading && !setup}>{loading ? 'Speicher öffnen …' : setup ? 'Deine PIN.\nDein Zugang.' : 'Willkommen zurück.'}</AppText>
    <AppText literal style={{ color: c.mutedForeground, textAlign: 'center' }}>{setup
      ? language === 'en' ? 'Choose an eight-digit PIN.' : 'Lege eine achtstellige PIN fest.'
      : language === 'en' ? 'Enter your PIN.' : 'Gib deine PIN ein.'}</AppText>
    {storageError && <Notice error>{storageError}</Notice>}
    {Platform.OS === 'ios' && <Notice>{language === 'en'
      ? 'An iPhone device passcode is required in addition to your app PIN. If you remove the device passcode or lose this device, protected messages cannot be recovered.'
      : 'Zusätzlich zur App-PIN ist ein iPhone-Gerätecode erforderlich. Entfernst du den Gerätecode oder verlierst du dieses Gerät, sind die geschützten Nachrichten nicht wiederherstellbar.'}</Notice>}
    {error && <Notice error>{error}</Notice>}
    {!loading && !storageError && <Card>
      <TextInput testID="app-pin" accessibilityLabel={setup ? 'Achtstellige PIN' : 'PIN'} value={pin} onChangeText={s => setPin(s.replace(/\D/g, '').slice(0, 8))}
        secureTextEntry keyboardType="number-pad" maxLength={8} autoComplete="off" placeholder={setup ? 'PIN · 8 Ziffern' : 'PIN'} placeholderTextColor={c.mutedForeground}
        style={[layout.input, { color: c.foreground, borderColor: c.input }]} />
      {setup && <TextInput testID="app-pin-confirm" accessibilityLabel="PIN bestätigen" value={confirmation} onChangeText={s => setConfirmation(s.replace(/\D/g, '').slice(0, 8))}
        secureTextEntry keyboardType="number-pad" maxLength={8} autoComplete="off" placeholder="PIN wiederholen" placeholderTextColor={c.mutedForeground}
        style={[layout.input, { color: c.foreground, borderColor: c.input }]} />}
      {blockedUntil > now && <Notice>Noch {Math.ceil((blockedUntil - now) / 1000)} Sekunden warten.</Notice>}
      <Action testID="unlock-app" label={setup ? 'PIN festlegen' : 'Entsperren'} icon="unlock" busy={busy}
        disabled={!(setup ? validAppPin(pin) : validUnlockPin(pin)) || (setup && pin !== confirmation) || blockedUntil > now}
        onPress={() => void run(() => unlock(pin, confirmation))} />
      {biometric && <Action label="Mit Biometrie entsperren" secondary busy={busy} onPress={() => void run(unlockBio)} />}
      {setup && <AppText variant="small" style={{ color: c.mutedForeground }}>Merke dir deine PIN. Es gibt keine Wiederherstellung über einen Server.</AppText>}
    </Card>}
    {(!setup || storageError) && (resetStep ? <Card>
      <Notice error>Alle lokalen Kontakte, Schlüssel und Nachrichten einschließlich alter Archive werden unwiderruflich gelöscht. Alte Nachrichtenlinks sind danach nicht mehr lesbar.</Notice>
      <Action label="Alle lokalen Daten endgültig löschen" danger busy={busy} onPress={() => void run(reset)} />
      <Action label="Abbrechen" secondary disabled={busy} onPress={() => setResetStep(false)} />
    </Card> : <Pressable testID="forgot-pin" accessibilityRole="button" accessibilityLabel={language === 'en' ? 'Forgot PIN?' : 'PIN vergessen?'}
      accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => setResetStep(true)}
      style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', alignItems: 'center', opacity: busy ? 0.4 : pressed ? 0.7 : 1 })}>
      <AppText literal style={{ color: c.primary, textDecorationLine: 'underline', textAlign: 'center' }}>{language === 'en' ? 'Forgot PIN?' : 'PIN vergessen?'}</AppText>
    </Pressable>)}
  </ScrollView></Screen>;
}