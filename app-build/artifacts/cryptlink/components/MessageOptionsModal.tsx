import React, { useEffect, useRef, useState } from 'react';
import { AppState, Modal, Pressable, Switch, View } from 'react-native';
import { TextInput } from '@/components/LocalizedTextInput';
import { KeyboardAwareScrollViewCompat } from '@/components/KeyboardAwareScrollViewCompat';
import { Action, AppText, Notice, layout } from '@/components/ui';
import { useColors } from '@/hooks/useColors';
import { NO_OPTIONS, PASSWORD_MAX, PASSWORD_MIN, passwordValid, scalarCount, type MessageOptions } from '@/lib/message-options';

function Sheet({ visible, onClose, children, testID }: { visible: boolean; onClose: () => void; children: React.ReactNode; testID: string }) {
  const c = useColors();
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
    <View style={{ flex: 1, justifyContent: 'center', padding: 20, backgroundColor: 'rgba(0,0,0,0.5)' }}>
      <View testID={testID} style={{ backgroundColor: c.card, borderColor: c.border, borderWidth: 1, borderRadius: 16, maxHeight: '90%', overflow: 'hidden' }}>
        <KeyboardAwareScrollViewCompat keyboardShouldPersistTaps="handled" bottomOffset={24} contentContainerStyle={{ padding: 18, gap: 14 }}>{children}</KeyboardAwareScrollViewCompat>
      </View>
    </View>
  </Modal>;
}

const pad = (n: number) => String(n).padStart(2, '0');
const fmtDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fmtTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const defaultSendAt = () => { const d = new Date(); d.setSeconds(0, 0); d.setMinutes(d.getMinutes() + 1); d.setHours(d.getHours() + 1); return d.getTime(); };
/** Strict local date/time; rejects normalised dates and nonexistent DST times. */
function parseLocal(date: string, time: string): number | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim()); const tm = /^(\d{2}):(\d{2})$/.exec(time.trim());
  if (!dm || !tm) return null;
  const [y, mo, da, h, mi] = [+dm[1], +dm[2], +dm[3], +tm[1], +tm[2]];
  if (h > 23 || mi > 59) return null;
  const d = new Date(y, mo - 1, da, h, mi, 0, 0);
  if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== da || d.getHours() !== h || d.getMinutes() !== mi) return null;
  const at = d.getTime();
  return at > 0 && at <= 4_102_444_800_000 ? at : null;
}

export function MessageOptionsModal({ visible, value, onApply, onClose, t, scheduleAvailable = false }: {
  scheduleAvailable?: boolean;
  visible: boolean; value: MessageOptions; onApply: (v: MessageOptions) => void; onClose: () => void; t: (de: string, en: string) => string;
}) {
  const c = useColors();
  const [oneTime, setOneTime] = useState(value.oneTime);
  const [protect, setProtect] = useState(value.password.length > 0);
  const [password, setPassword] = useState(value.password);
  const [show, setShow] = useState(false);
  const [scheduled, setScheduled] = useState(false);
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const loadSchedule = (at: number | undefined) => {
    setScheduled(typeof at === 'number'); const d = new Date(typeof at === 'number' ? at : defaultSendAt()); setDate(fmtDate(d)); setTime(fmtTime(d));
  };
  useEffect(() => { if (visible) { setOneTime(value.oneTime); setProtect(value.password.length > 0); setPassword(value.password); setShow(false); loadSchedule(value.sendAt); setNow(Date.now()); } }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => { if (s !== 'active') { setPassword(''); setShow(false); } });
    return () => { sub.remove(); setPassword(''); };
  }, []);
  const n = scalarCount(password);
  useEffect(() => { if (!visible || !scheduled) return; const id = setInterval(() => setNow(Date.now()), 15000); return () => clearInterval(id); }, [visible, scheduled]);
  const sendAt = parseLocal(date, time);
  const schedOn = scheduleAvailable && scheduled;
  const schedOk = !schedOn || (sendAt !== null && sendAt > now);
  const ok = (!protect || passwordValid(password)) && schedOk;
  const apply = () => {
    const at = parseLocal(date, time);
    if (schedOn && (at === null || at <= Date.now())) { setNow(Date.now()); return; }
    const next: MessageOptions = { oneTime, password: protect ? password : '', ...(schedOn && at !== null ? { sendAt: at } : {}) };
    onApply(next); setPassword('');
  };
  return <Sheet visible={visible} onClose={onClose} testID="message-options-modal">
    <AppText literal variant="title">{t('Nachrichtenoptionen', 'Message options')}</AppText>
    <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Gilt nur für die nächste Nachricht, vor der Verschlüsselung.', 'Applies to the next message only, before encryption.')}</AppText>
    <View style={[layout.row, { alignItems: 'center', gap: 12 }]}>
      <View style={{ flex: 1 }}>
        <AppText literal>{t('Einmalige Anzeige', 'One-time display')}</AppText>
      </View>
      <Switch testID="option-one-time" accessibilityLabel={t('Einmalige Anzeige', 'One-time display')} value={oneTime} onValueChange={setOneTime} />
    </View>
    <View style={[layout.row, { alignItems: 'center', gap: 12 }]}>
      <View style={{ flex: 1 }}>
        <AppText literal>{t('Passwortschutz', 'Password protection')}</AppText>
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
      <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Groß-/Kleinschreibung zählt; Leerzeichen bleiben erhalten.', 'Case-sensitive; spaces are kept.')}</AppText>
    </View>}
    {scheduleAvailable && <View style={[layout.row, { alignItems: 'center', gap: 12 }]}>
      <View style={{ flex: 1 }}>
        <AppText literal>{t('Später senden', 'Send later')}</AppText>
        <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Nur Push → P2P. Ab Termin senden, sobald Qyveil entsperrt und geöffnet ist. Lokale iPhone-Erinnerung zum Termin. Bis zum Versand stornierbar.', 'Push → P2P only. Send from this time when Qyveil is unlocked and open. Local iPhone reminder at the chosen time. Cancellable until dispatch.')}</AppText>
      </View>
      <Switch testID="option-schedule" accessibilityLabel={t('Später senden', 'Send later')} value={scheduled}
        onValueChange={v => { setScheduled(v); setNow(Date.now()); if (v && parseLocal(date, time) === null) loadSchedule(undefined); }} />
    </View>}
    {schedOn && <View style={{ gap: 8 }}>
      <View style={[layout.row, { gap: 8 }]}>
        <View style={{ flex: 3 }}>
          <TextInput testID="option-schedule-date" accessibilityLabel={t('Datum (JJJJ-MM-TT)', 'Date (YYYY-MM-DD)')} value={date} onChangeText={setDate}
            placeholder={t('JJJJ-MM-TT', 'YYYY-MM-DD')} placeholderTextColor={c.mutedForeground} autoCorrect={false} autoCapitalize="none" maxLength={10}
            keyboardType="numbers-and-punctuation" style={[layout.input, { color: c.foreground, borderColor: c.input }]} />
        </View>
        <View style={{ flex: 2 }}>
          <TextInput testID="option-schedule-time" accessibilityLabel={t('Uhrzeit (HH:mm)', 'Time (HH:mm)')} value={time} onChangeText={setTime}
            placeholder="HH:mm" placeholderTextColor={c.mutedForeground} autoCorrect={false} autoCapitalize="none" maxLength={5}
            keyboardType="numbers-and-punctuation" style={[layout.input, { color: c.foreground, borderColor: c.input }]} />
        </View>
      </View>
      <AppText literal variant="small" accessibilityLiveRegion="polite" style={{ color: schedOk ? c.mutedForeground : c.destructive }}>
        {sendAt === null ? t('Ungültiges Datum oder Uhrzeit (Ortszeit).', 'Invalid date or time (local time).')
          : sendAt <= now ? t('Zeitpunkt muss in der Zukunft liegen.', 'Time must be in the future.')
          : t('Ortszeit dieses Geräts.', 'Local time on this device.')}
      </AppText>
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
