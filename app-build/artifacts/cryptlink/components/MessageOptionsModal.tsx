import React, { useEffect, useRef, useState } from 'react';
import { AppState, Modal, Pressable, Switch, View } from 'react-native';
import { TextInput } from '@/components/LocalizedTextInput';
import { Action, AppText, Notice, layout } from '@/components/ui';
import { useColors } from '@/hooks/useColors';
import { NO_OPTIONS, PASSWORD_MAX, PASSWORD_MIN, passwordValid, scalarCount, type MessageOptions } from '@/lib/message-options';

function Sheet({ visible, onClose, children, testID }: { visible: boolean; onClose: () => void; children: React.ReactNode; testID: string }) {
  const c = useColors();
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
    <View style={{ flex: 1, justifyContent: 'center', padding: 20, backgroundColor: 'rgba(0,0,0,0.5)' }}>
      <View testID={testID} style={{ backgroundColor: c.card, borderColor: c.border, borderWidth: 1, borderRadius: 16, padding: 18, gap: 14 }}>{children}</View>
    </View>
  </Modal>;
}

export function MessageOptionsModal({ visible, value, onApply, onClose, t }: {
  visible: boolean; value: MessageOptions; onApply: (v: MessageOptions) => void; onClose: () => void; t: (de: string, en: string) => string;
}) {
  const c = useColors();
  const [oneTime, setOneTime] = useState(value.oneTime);
  const [protect, setProtect] = useState(value.password.length > 0);
  const [password, setPassword] = useState(value.password);
  const [show, setShow] = useState(false);
  useEffect(() => { if (visible) { setOneTime(value.oneTime); setProtect(value.password.length > 0); setPassword(value.password); setShow(false); } }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => { if (s !== 'active') { setPassword(''); setShow(false); } });
    return () => { sub.remove(); setPassword(''); };
  }, []);
  const n = scalarCount(password);
  const ok = !protect || passwordValid(password);
  const apply = () => { onApply({ oneTime, password: protect ? password : '' }); setPassword(''); };
  return <Sheet visible={visible} onClose={onClose} testID="message-options-modal">
    <AppText literal variant="title">{t('Nachrichtenoptionen', 'Message options')}</AppText>
    <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Gilt nur für die nächste Nachricht, vor der Verschlüsselung.', 'Applies to the next message only, before encryption.')}</AppText>
    <View style={[layout.row, { alignItems: 'center', gap: 12 }]}>
      <View style={{ flex: 1 }}>
        <AppText literal>{t('Einmalige Anzeige', 'One-time display')}</AppText>
        <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Nach dem Lesen gelöscht. Bilder: nach 1 Sekunde sichtbarer Anzeige. Audio: nach 95 % Wiedergabe, unter 5 Sekunden erst am Ende. Vorher abgebrochene Medien bleiben erneut öffnbar.', 'Deleted once read. Images: after 1 second of visible display. Audio: after 95% playback; under 5 seconds, only at the end. Interrupted media can be reopened before that point.')}</AppText>
      </View>
      <Switch testID="option-one-time" accessibilityLabel={t('Einmalige Anzeige', 'One-time display')} value={oneTime} onValueChange={setOneTime} />
    </View>
    <View style={[layout.row, { alignItems: 'center', gap: 12 }]}>
      <View style={{ flex: 1 }}>
        <AppText literal>{t('Passwortschutz', 'Password protection')}</AppText>
        <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Zusätzlich zur Verschlüsselung. Kein App- oder Panik-PIN.', 'On top of encryption. Not your app or panic PIN.')}</AppText>
      </View>
      <Switch testID="option-password" accessibilityLabel={t('Passwortschutz', 'Password protection')} value={protect}
        onValueChange={v => { setProtect(v); if (!v) setPassword(''); }} />
    </View>
    {protect && <View style={{ gap: 8 }}>
      <TextInput testID="option-password-input" accessibilityLabel={t('Passwort', 'Password')} secureTextEntry={!show}
        autoCapitalize="none" autoCorrect={false} autoComplete="off" spellCheck={false} textContentType="none"
        value={password} onChangeText={setPassword} placeholder={t('Passwort · 8–20 Zeichen', 'Password · 8–20 characters')}
        placeholderTextColor={c.mutedForeground} style={[layout.input, { color: c.foreground, borderColor: c.input }]} />
      <View style={[layout.row, { justifyContent: 'space-between' }]}>
        <AppText literal variant="small" style={{ color: ok ? c.mutedForeground : c.destructive }}>{`${n}/${PASSWORD_MAX} · min. ${PASSWORD_MIN}`}</AppText>
        <Pressable accessibilityRole="button" onPress={() => setShow(v => !v)} hitSlop={8}>
          <AppText literal variant="small">{show ? t('Verbergen', 'Hide') : t('Anzeigen', 'Show')}</AppText>
        </Pressable>
      </View>
      <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Groß-/Kleinschreibung zählt; Leerzeichen bleiben erhalten. Es wird nicht gespeichert und kann nicht wiederhergestellt werden. Beide Geräte brauchen den aktuellen Build. Kurze, häufige Passwörter sind schwach: lieber lang und zufällig (bis 20 Zeichen).', 'Case-sensitive; spaces are kept. It is not stored and cannot be recovered. Both devices need the updated build. Short, common passwords are weak: prefer long and random (up to 20 characters).')}</AppText>
    </View>}
    <View style={layout.row}>
      <View style={{ flex: 1 }}><Action testID="options-apply" label={t('Übernehmen', 'Apply')} disabled={!ok} onPress={apply} /></View>
      <View style={{ flex: 1 }}><Action testID="options-cancel" label={t('Abbrechen', 'Cancel')} secondary onPress={() => { setPassword(''); onClose(); }} /></View>
    </View>
    {oneTime || protect ? null : <Notice>{t('Beide Optionen sind aus.', 'Both options are off.')}</Notice>}
  </Sheet>;
}

/** Recipient prompt; password lives only in this modal state. */
export function usePasswordPrompt(english: boolean) {
  const t = (de: string, en: string) => english ? en : de;
  const c = useColors();
  const [open, setOpen] = useState(false);
  const [wrong, setWrong] = useState(false);
  const [value, setValue] = useState('');
  const resolver = useRef<((v: string | null) => void) | null>(null);
  const finish = (v: string | null) => { const r = resolver.current; resolver.current = null; setValue(''); setOpen(false); r?.(v); };
  const finishRef = useRef(finish); finishRef.current = finish;
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => { if (s !== 'active' && resolver.current) finishRef.current(null); });
    return () => { sub.remove(); finishRef.current(null); };
  }, []);
  const ask = (retry: boolean) => new Promise<string | null>(resolve => {
    resolver.current?.(null); resolver.current = resolve; setValue(''); setWrong(retry); setOpen(true);
  });
  const element = <Sheet visible={open} onClose={() => finish(null)} testID="password-prompt">
    <AppText literal variant="title">{t('Passwort erforderlich', 'Password required')}</AppText>
    <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Diese Nachricht ist zusätzlich passwortgeschützt.', 'This message is additionally password protected.')}</AppText>
    {wrong && <Notice error>{t('Falsches Passwort. Die Nachricht wurde nicht verbraucht.', 'Wrong password. The message was not consumed.')}</Notice>}
    <TextInput testID="read-password-input" accessibilityLabel={t('Passwort', 'Password')} secureTextEntry autoFocus
      autoCapitalize="none" autoCorrect={false} autoComplete="off" spellCheck={false} textContentType="none"
      value={value} onChangeText={setValue} placeholder={t('Passwort', 'Password')} placeholderTextColor={c.mutedForeground}
      style={[layout.input, { color: c.foreground, borderColor: c.input }]} />
    <View style={layout.row}>
      <View style={{ flex: 1 }}><Action testID="read-password-submit" label={t('Öffnen', 'Open')} disabled={!value} onPress={() => finish(value)} /></View>
      <View style={{ flex: 1 }}><Action testID="read-password-cancel" label={t('Abbrechen', 'Cancel')} secondary onPress={() => finish(null)} /></View>
    </View>
  </Sheet>;
  return { ask, element };
}
export { NO_OPTIONS };
