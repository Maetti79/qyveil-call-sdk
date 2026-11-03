import React, { useState } from 'react';
import { View } from 'react-native';
import { TextInput } from './LocalizedTextInput';
import { useAppLock } from '@/providers/AppLockProvider';
import { useColors } from '@/hooks/useColors';
import { Action, AppText, Card, Notice, layout } from './ui';
import { useLanguage } from '@/providers/LanguageProvider';
import { validAppPin, validUnlockPin } from '@/lib/app-lock';
import { PanicPinSettings } from './PanicPinSettings';

export function SecuritySettings({ embedded = false, includePanic = true }: { embedded?: boolean; includePanic?: boolean }) {
  const { language } = useLanguage();
  const auth = useAppLock(); const c = useColors();
  const [pin, setPin] = useState(''); const [next, setNext] = useState(''); const [repeat, setRepeat] = useState('');
  const [changing, setChanging] = useState(false); const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null); const [notice, setNotice] = useState<string | null>(null);
  const field = (value: string, setter: (value: string) => void, label: string) => <TextInput
    value={value} onChangeText={text => setter(text.replace(/\D/g, '').slice(0, 8))} accessibilityLabel={label}
    secureTextEntry keyboardType="number-pad" maxLength={8} autoComplete="off" placeholder={label} placeholderTextColor={c.mutedForeground}
    style={[layout.input, { color: c.foreground, borderColor: c.input }]} />;
  const run = async (work: () => Promise<void>, message: string) => {
    setBusy(true); setError(null); setNotice(null);
    try { await work(); setNotice(message); setChanging(false); }
    catch (e) { setError(e instanceof Error ? e.message : 'Die Änderung ist fehlgeschlagen.'); }
    finally { setBusy(false); setPin(''); setNext(''); setRepeat(''); }
  };
  const Container = embedded ? View : Card;
  return <><Container style={{ gap: 12 }}>
    {!embedded && <AppText literal variant="label">App-PIN</AppText>}
    <AppText literal variant="small">{language === 'en' ? '8 digits. Cannot be recovered.' : '8 Ziffern. Keine Wiederherstellung.'}</AppText>
    <>
      {field(pin, setPin, 'Aktuelle PIN')}
      {changing ? <>
        {field(next, setNext, 'Neue PIN · 8 Ziffern')}
        {field(repeat, setRepeat, 'Neue PIN wiederholen')}
        <Action label="Neue PIN speichern" busy={busy} disabled={!validUnlockPin(pin) || !validAppPin(next) || next !== repeat}
          onPress={() => void run(() => auth.changePin(pin, next), 'PIN geändert. Deine Nachrichten bleiben erhalten.')} />
        <Action label="Abbrechen" secondary disabled={busy} onPress={() => { setChanging(false); setPin(''); setNext(''); setRepeat(''); }} />
      </> : <Action label="PIN ändern" secondary disabled={busy} onPress={() => { setChanging(true); setNotice(null); }} />}
    </>
    {error && <Notice error>{error}</Notice>}
    {notice && <Notice>{notice}</Notice>}
  </Container>{includePanic && <PanicPinSettings/>}</>;
}