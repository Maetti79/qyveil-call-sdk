import React, { useEffect, useRef, useState } from 'react';
import { AppState, Platform, Pressable, View } from 'react-native';
import { requireNativeView } from 'expo';
import { nativePrivacy, requirePrivacy } from '@/lib/guard';
import { Feather } from '@expo/vector-icons';
import type { LocalMessage } from '@/lib/history';
import { useVault } from '@/providers/VaultProvider';
import { beginRead, hideRead, readDeadline, watchRead } from '@/lib/reading';
import { Action, AppText, Card, Notice } from './ui';
import { useColors } from '@/hooks/useColors';
import { useLanguage } from '@/providers/LanguageProvider';

const PrivacyView = nativePrivacy ? requireNativeView<{
  privacyID: string; style: object;
  onVisibility: (event: { nativeEvent: { visible: boolean } }) => void;
}>('CryptLinkPrivacy') : null;

export function ProtectedMessage({ message }: { message: LocalMessage }) {
  const vault = useVault(); const c = useColors();
  const { t } = useLanguage();
  const readSeconds = vault.settings.readSeconds ?? 15;
  const [text, setText] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(15);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const version = useRef(0);
  useEffect(() => {
    mounted.current = true;
    const unwatch = watchRead(() => {
      version.current++; setText(null); setBusy(false); setConfirmDelete(false);
      if (timer.current) clearInterval(timer.current); timer.current = null;
    });
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') { hideRead(); setConfirmDelete(false); }
    });
    return () => {
      mounted.current = false; version.current++; unwatch(); sub.remove();
      if (timer.current) clearInterval(timer.current);
      if (Platform.OS !== 'web') hideRead();
    };
  }, [message.id]);
  const open = async () => {
    const current = beginRead(); const request = ++version.current;
    setBusy(true); setError(null);
    let value = '';
    try {
      await requirePrivacy();
      const token = Platform.OS === 'web' ? null : await nativePrivacy!.prepare(message.id);
      if (!mounted.current || request !== version.current || !current()) return;
      value = await vault.readMessage(message.id);
      if (!mounted.current || request !== version.current || !current() || AppState.currentState !== 'active') return;
      const deadline = readDeadline(performance.now(), Date.now(), readSeconds);
      if (Platform.OS !== 'web') {
        if (!token || !await nativePrivacy!.show(token, value, readSeconds)) {
          throw new Error('Nachricht gesperrt: App inaktiv, Aufnahme/Spiegelung erkannt oder Lesefreigabe abgelaufen.');
        }
        if (!mounted.current || request !== version.current || !current()) { hideRead(); return; }
      }
      // Native plaintext is never rendered in a React Text element or retained in state.
      setSeconds(readSeconds); setText(Platform.OS === 'web' ? value : '');
      timer.current = setInterval(() => {
        if (deadline.expired(performance.now(), Date.now()) || !current()) { hideRead(); return; }
        setSeconds(deadline.remaining(performance.now(), Date.now()));
      }, 50);
    } catch (e) {
      if (mounted.current && request === version.current) setError(e instanceof Error ? e.message : 'Die Nachricht konnte nicht geöffnet werden.');
    } finally { value = ''; if (mounted.current && request === version.current) setBusy(false); }
  };
  const remove = async () => {
    hideRead(); setDeleting(true); setError(null);
    try { await vault.deleteMessage(message.id); }
    catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : 'Die Nachricht konnte nicht gelöscht werden.');
    } finally { if (mounted.current) setDeleting(false); }
  };
  return <Card style={{ padding: 14, borderRadius: 8,
    backgroundColor: message.direction === 'outgoing' ? c.secondary : c.card,
    borderColor: message.direction === 'outgoing' ? c.input : c.border }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <AppText variant="small" style={{ color: c.primary, flex: 1 }}>{text === null ? 'ENCRYPTED' : `SICHTBAR · ${seconds} s`}</AppText>
      {text !== null && <Pressable testID={`delete-message-${message.id}`} accessibilityRole="button"
        accessibilityLabel={t('Lokal löschen')} disabled={confirmDelete || deleting}
        onPress={() => { setError(null); setConfirmDelete(true); }}
        style={({ pressed }) => ({ width: 44, height: 44, marginVertical: -10, marginRight: -8,
          alignItems: 'center', justifyContent: 'center', opacity: pressed || confirmDelete || deleting ? 0.5 : 1 })}>
        <Feather name="trash-2" size={18} color={c.destructive} />
      </Pressable>}
    </View>
    {Platform.OS === 'web' ? <>
      <AppText literal={text !== null}>{text ?? 'Verschlüsselte Nachricht'}</AppText>
      <AppText variant="small">Browser-Testmodus · kein nativer Aufnahme- oder App-Wechsel-Schutz</AppText>
    </> : <>
      {text === null && <AppText>Verschlüsselte Nachricht</AppText>}
      {PrivacyView && <PrivacyView privacyID={message.id}
        style={{ height: text === null ? 1 : 200, width: '100%' }}
        onVisibility={({ nativeEvent }) => {
          if (!nativeEvent.visible) { setText(null); setConfirmDelete(false); }
        }} />}
    </>}
    <Action label={text === null ? `Für ${readSeconds} Sekunden öffnen` : 'Jetzt verbergen'} icon="lock" busy={busy} disabled={confirmDelete || deleting}
      onPress={() => text === null ? void open() : hideRead()} />
    {text !== null && confirmDelete && <>
      <Notice>Nur diese Nachricht auf diesem Gerät löschen? Die Kopie der anderen Person und eure Verbindung bleiben erhalten. Bereits geteilte Links werden nicht zurückgerufen.</Notice>
      <Action testID={`confirm-delete-${message.id}`} label="Nachricht lokal löschen" icon="trash-2" danger busy={deleting} onPress={() => void remove()} />
      <Action label="Abbrechen" secondary disabled={deleting} onPress={() => setConfirmDelete(false)} />
    </>}
    {error && <Notice error>{error}</Notice>}
    {message.status === 'pending' && <AppText variant="small" style={{ color: c.mutedForeground }}>Prüfung beim Öffnen</AppText>}
  </Card>;
}