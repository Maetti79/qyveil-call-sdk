import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { Action, AppText, Card, Notice, layout } from '@/components/ui';
import { TextInput } from '@/components/LocalizedTextInput';
import { useColors } from '@/hooks/useColors';
import { tokens } from '@/constants/colors';

export type RemotePairingViewState = {
  phase: 'choice' | 'waiting' | 'verify' | 'complete' | 'error';
  role: 'a' | 'b' | null;
  invitation: string;
  tan: string;
  remainingSeconds: number;
  attemptsLeft: number;
  busy: boolean;
  error: string;
  ownConfirmed?: boolean;
};

type Props = {
  state: RemotePairingViewState;
  t: (de: string, en: string) => string;
  onStart: () => void;
  onJoin: (code: string) => void;
  onVerify: (tan: string) => void;
  onCancel: () => void;
};

const mono = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });
const fmt = (s: number) => { const v = Math.max(0, Math.floor(s)); return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`; };

export function RemotePairingPanel({ state, t, onStart, onJoin, onVerify, onCancel }: Props) {
  const c = useColors();
  const [code, setCode] = useState('');
  const [peerTan, setPeerTan] = useState('');
  useEffect(() => { if (state.phase !== 'verify') setPeerTan(''); }, [state.phase]);
  const { busy } = state;
  const inputStyle = [layout.input, { borderColor: c.border, color: c.foreground, backgroundColor: c.card }];
  const L = (s: string) => <AppText literal>{s}</AppText>;
  const title = (s: string) => <AppText literal variant="title" accessibilityRole="header">{s}</AppText>;
  const line = (s: string) => <AppText literal style={{ color: c.mutedForeground }}>{s}</AppText>;
  const cancel = (label = t('Abbrechen', 'Cancel')) =>
    <Action secondary label={label} icon="x" onPress={onCancel} testID="remote-pairing-cancel" />;

  let body: React.ReactNode;
  switch (state.phase) {
    case 'choice':
      body = <>
        {title('Rendezvous Code')}
        {line(t('Nur mit einer Person, die du kennst.', 'Only with someone you know.'))}
        <Action label={t('Rendezvous starten', 'Start rendezvous')} icon="play" onPress={onStart} busy={busy} testID="remote-pairing-start" />
        <Card tone="receive">
          <AppText literal variant="label">{t('Code erhalten?', 'Got a code?')}</AppText>
          <TextInput testID="remote-pairing-join-code" value={code} onChangeText={setCode} editable={!busy}
            autoCapitalize="characters" autoCorrect={false} spellCheck={false} translatePlaceholder={false}
            placeholder={t('Einladungscode', 'Invitation code')} accessibilityLabel={t('Einladungscode', 'Invitation code')}
            placeholderTextColor={c.mutedForeground} style={inputStyle} returnKeyType="go"
            onSubmitEditing={() => { if (code.trim() && !busy) onJoin(code.trim()); }} />
          <Action tone="receive" label={t('Rendezvous beitreten', 'Join rendezvous')} icon="log-in"
            onPress={() => onJoin(code.trim())} busy={busy} disabled={!code.trim()} testID="remote-pairing-join" />
        </Card>
      </>;
      break;
    case 'waiting':
      body = <>
        {title(t('Warten', 'Waiting'))}
        {line(t('App geöffnet lassen, bis die andere Person beitritt.', 'Keep the app open until the other person joins.'))}
        {state.role === 'a' && !!state.invitation && <Card tone="send">
          <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Einladung', 'Invitation')}</AppText>
          <AppText literal selectable accessibilityLabel={t('Einladungscode', 'Invitation code')}
            variant="label" style={{ letterSpacing: 1.5, color: c.primary }}>{state.invitation}</AppText>
        </Card>}
        <View style={[layout.row, { justifyContent: 'space-between' }]}>
          {L(t('Verbleibend', 'Remaining'))}
          <AppText literal variant="label" accessibilityLiveRegion="polite" style={{ color: c.primary }}>{fmt(state.remainingSeconds)}</AppText>
        </View>
        {cancel()}
      </>;
      break;
    case 'verify': {
      const tan = state.tan.replace(/\s/g, '');
      body = <>
        {title(t('TAN prüfen', 'Check TAN'))}
        {line(t('Deine TAN vorlesen. Die TAN der anderen Person eintippen.', 'Read your TAN aloud. Type the other person\'s TAN.'))}
        {line(`${t('Verbleibend', 'Remaining')}: ${fmt(state.remainingSeconds)}`)}
        {!!state.error && <Notice error>{state.error}</Notice>}
        {state.ownConfirmed && <Notice>{t('Deine Prüfung ist abgeschlossen. Warte auf die andere Person.', 'Your check is complete. Waiting for the other person.')}</Notice>}
        <Card tone="send">
          <AppText literal variant="small" style={{ color: c.mutedForeground }}>{t('Deine TAN', 'Your TAN')}</AppText>
          <AppText literal accessibilityLabel={`${t('Deine TAN', 'Your TAN')}: ${tan.split('').join(' ')}`}
            variant="title" style={{ letterSpacing: 3, color: c.primary, textAlign: 'center' }}>
            {`${tan.slice(0, 4)} ${tan.slice(4, 8)}`}
          </AppText>
        </Card>
        <Card tone="receive">
          <AppText literal variant="label">{t('TAN der anderen Person', 'Other person\'s TAN')}</AppText>
          {/* Polling also sets busy. Disabling this input then dismisses the iOS keyboard. */}
          <TextInput testID="remote-pairing-tan-input" value={peerTan} maxLength={8} editable={!state.ownConfirmed}
            onChangeText={v => setPeerTan(v.replace(/\s/g, '').toUpperCase())}
            autoCapitalize="characters" autoCorrect={false} spellCheck={false} autoComplete="off" textContentType="none"
            translatePlaceholder={false} placeholder="________" placeholderTextColor={c.mutedForeground}
            accessibilityLabel={t('TAN der anderen Person', 'Other person\'s TAN')}
            style={[inputStyle, { fontFamily: mono, letterSpacing: 4, textAlign: 'center' }]} />
          <AppText literal variant="small" style={{ color: c.mutedForeground }}>
            {`${t('Versuche übrig', 'Attempts left')}: ${state.attemptsLeft}`}
          </AppText>
          <Action tone="receive" label={t('Prüfen', 'Verify')} icon="check" onPress={() => onVerify(peerTan)}
            busy={busy} disabled={peerTan.length !== 8 || state.ownConfirmed} testID="remote-pairing-verify" />
        </Card>
        {cancel()}
      </>;
      break;
    }
    case 'complete':
      body = <>
        {title(t('Abgeschlossen', 'Complete'))}
        <Card tone="send">
          {L(t('Beide TANs bestätigt. Der Kontakt ist unter Verbindungen verfügbar.', 'Both TANs confirmed. The contact is available under Connections.'))}
        </Card>
        {cancel(t('Schließen', 'Close'))}
      </>;
      break;
    default:
      body = <>
        {title(t('Fehler', 'Error'))}
        <Notice error>{state.error}</Notice>
        {cancel(t('Schließen', 'Close'))}
      </>;
  }

  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" automaticallyAdjustKeyboardInsets
      contentContainerStyle={[layout.page, { paddingTop: tokens.space.md }]}>
      <Notice>{t('Nur während eines Gesprächs mit einer bekannten Person verwenden. Die TAN-Authentifizierung ist noch nicht als post-quantum-sicher qualifiziert.', 'Use only while talking to someone you know. TAN authentication has not yet been qualified as post-quantum secure.')}</Notice>
      {body}
    </ScrollView>
  </KeyboardAvoidingView>;
}

export default RemotePairingPanel;
