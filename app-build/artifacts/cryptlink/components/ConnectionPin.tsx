import React, { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, ScrollView } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useVault } from '@/providers/VaultProvider';
import { useColors } from '@/hooks/useColors';
import { validPin } from '@/lib/app-lock';
import { TextInput } from './LocalizedTextInput';
import { Action, AppText, Card, Notice, Screen, layout } from './ui';

function PinInput({ value, onChange, label, testID }: {
  value: string; onChange: (value: string) => void; label: string; testID: string;
}) {
  const c = useColors();
  return <TextInput testID={testID} accessibilityLabel={label} placeholder={label}
    value={value} onChangeText={text => onChange(text.replace(/\D/g, '').slice(0, 6))}
    secureTextEntry keyboardType="number-pad" maxLength={6} autoComplete="off"
    style={[layout.input, { color: c.foreground, borderColor: c.input }]} />;
}

export function ConnectionGate({ id, children }: { id?: string; children: ReactNode }) {
  const vault = useVault();
  const latest = useRef(vault); latest.current = vault;
  const [focused, setFocused] = useState(false);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const blockedUntil = id ? vault.connectionBlockedUntil(id) : 0;
  const remaining = Math.max(0, Math.ceil((blockedUntil - now) / 1000));
  useEffect(() => {
    setNow(Date.now());
    if (blockedUntil <= Date.now()) return;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= blockedUntil) clearInterval(timer);
    }, 250);
    return () => clearInterval(timer);
  }, [blockedUntil]);
  const epoch = useRef(0);
  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => {
      epoch.current++; setFocused(false); setPin(''); setError(null); setBusy(false);
      if (id) latest.current.lockConnection(id);
    };
  }, [id]));
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') { epoch.current++; setPin(''); setError(null); setBusy(false); }
    });
    return () => sub.remove();
  }, []);
  if (!focused) return null;
  if (!id || (vault.ready && vault.connectionUnlocked(id))) return <>{children}</>;
  const unlock = async () => {
    const request = epoch.current;
    setBusy(true); setError(null);
    try { await vault.unlockConnection(id, pin); }
    catch (e) { if (request === epoch.current) setError(e instanceof Error ? e.message : 'Die Aktion ist fehlgeschlagen.'); }
    finally { if (request === epoch.current) { setPin(''); setBusy(false); } }
  };
  return <Screen title="Verbindung entsperren" back>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={layout.page}>
      <AppText>Diese Verbindung ist mit einer eigenen PIN geschützt.</AppText>
      <PinInput testID="connection-unlock-pin" label="Verbindungs-PIN" value={pin} onChange={setPin} />
      {remaining > 0 ? <Notice error>{`Bitte ${remaining} Sekunden warten.`}</Notice> :
        error && !/^Bitte \d+ Sekunden warten\.$/.test(error) && <Notice error>{error}</Notice>}
      {vault.error && <Notice error>{vault.error}</Notice>}
      <Action testID="connection-unlock" label="Entsperren" icon="lock" busy={busy}
        disabled={remaining > 0 || !validPin(pin) || !vault.ready || !!vault.error} onPress={() => void unlock()} />
      <Action label="Abbrechen" secondary onPress={() => router.canGoBack() ? router.back() : router.replace('/')} />
    </ScrollView>
  </Screen>;
}

export function ConnectionPinSettings({ id }: { id: string }) {
  const vault = useVault();
  const enabled = vault.hasConnectionPin(id);
  const [current, setCurrent] = useState('');
  const [pin, setPin] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const save = async (remove = false) => {
    setError(null); setNotice(null);
    if (!remove && pin !== confirmation) { setError('Die PINs stimmen nicht überein.'); return; }
    setBusy(true);
    try {
      await vault.setConnectionPin(id, remove ? null : pin, current);
      setCurrent(''); setPin(''); setConfirmation('');
      setNotice(remove ? 'Verbindungs-PIN entfernt.' : 'Verbindungs-PIN gespeichert.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Die Aktion ist fehlgeschlagen.'); }
    finally { setBusy(false); }
  };
  return <Card>
    <AppText variant="label">Optionale Verbindungs-PIN</AppText>
    <AppText>Nur auf diesem Gerät. Beim Öffnen dieser Verbindung erforderlich. Ohne PIN bleibt alles wie bisher.</AppText>
    <Notice>Diese PIN ist eine zusätzliche Zugriffssperre, kein neuer Verschlüsselungsschlüssel. Vergessene Verbindungs-PINs können nicht wiederhergestellt werden.</Notice>
    {enabled && <PinInput testID="connection-current-pin" label="Aktuelle Verbindungs-PIN" value={current} onChange={setCurrent} />}
    <PinInput testID="connection-new-pin" label="Neue PIN (6 Ziffern)" value={pin} onChange={setPin} />
    <PinInput testID="connection-confirm-pin" label="Neue PIN bestätigen" value={confirmation} onChange={setConfirmation} />
    {error && <Notice error>{error}</Notice>}
    {notice && <Notice>{notice}</Notice>}
    <Action testID="connection-save-pin" label={enabled ? 'Verbindungs-PIN ändern' : 'Verbindungs-PIN festlegen'}
      busy={busy} disabled={!validPin(pin) || !validPin(confirmation) || (enabled && !validPin(current))}
      onPress={() => void save()} />
    {enabled && <Action testID="connection-remove-pin" label="Verbindungs-PIN entfernen" secondary
      disabled={busy || !validPin(current)} onPress={() => void save(true)} />}
  </Card>;
}