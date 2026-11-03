import React, { useEffect, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TextInput } from '@/components/LocalizedTextInput';
import { Action, AppText, layout } from '@/components/ui';
import { Details } from '@/components/pairing/kit';
import { useColors } from '@/hooks/useColors';
import { EMPTY_MESSAGE_SEARCH, type MessageKind, type MessageSearchFilter } from '@/lib/message-search';

type Tr = (de: string, en: string) => string;
type Icon = React.ComponentProps<typeof Feather>['name'];
const KINDS: { kind: MessageKind; icon: Icon; de: string; en: string }[] = [
  { kind: 'text', icon: 'message-square', de: 'Textnachrichten', en: 'Text messages' },
  { kind: 'voice', icon: 'mic', de: 'Sprachnachrichten', en: 'Voice messages' },
  { kind: 'image', icon: 'image', de: 'Bilder', en: 'Images' },
  { kind: 'file', icon: 'file', de: 'Dateien', en: 'Files' },
  { kind: 'location', icon: 'map-pin', de: 'Standorte', en: 'Locations' },
  { kind: 'payment', icon: 'credit-card', de: 'Zahlungen', en: 'Payments' },
];
const normalize = (v: MessageSearchFilter): MessageSearchFilter =>
  ({ query: v.query.trim(), kinds: KINDS.map(k => k.kind).filter(k => v.kinds.includes(k)) });

function Editor({ draft, setDraft, t, disabled, autoFocus }: {
  draft: MessageSearchFilter; setDraft: (v: MessageSearchFilter) => void; t: Tr; disabled?: boolean; autoFocus?: boolean;
}) {
  const c = useColors();
  const toggle = (k: MessageKind) => setDraft({ ...draft, kinds: draft.kinds.includes(k) ? draft.kinds.filter(x => x !== k) : [...draft.kinds, k] });
  return <View style={{ gap: 12 }}>
    <TextInput testID="message-search-query" accessibilityLabel={t('Suchbegriff', 'Search term')} autoFocus={autoFocus}
      value={draft.query} onChangeText={query => setDraft({ ...draft, query })} editable={!disabled}
      placeholder={t('Text oder Dateiname', 'Text or file name')} placeholderTextColor={c.mutedForeground}
      autoCapitalize="none" autoCorrect={false} returnKeyType="search"
      style={[layout.input, { color: c.foreground, borderColor: c.input }]} />
    <View accessibilityRole="none" style={[layout.row, { flexWrap: 'wrap', gap: 8 }]}>
      {KINDS.map(k => {
        const on = draft.kinds.includes(k.kind);
        return <Pressable key={k.kind} testID={`message-search-kind-${k.kind}`} accessibilityRole="checkbox"
          accessibilityState={{ checked: on, disabled: !!disabled }} accessibilityLabel={t(k.de, k.en)}
          disabled={disabled} onPress={() => toggle(k.kind)}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1,
            borderColor: on ? c.primary : c.border, backgroundColor: c.secondary, opacity: disabled ? .4 : pressed ? .7 : 1 })}>
          <Feather name={on ? 'check' : k.icon} size={15} color={on ? c.primary : c.mutedForeground} />
          <AppText literal variant="small" style={{ color: on ? c.primary : c.foreground, fontWeight: '600' }}>{t(k.de, k.en)}</AppText>
        </Pressable>;
      })}
    </View>
    <AppText literal variant="small" style={{ color: c.mutedForeground }}>
      {t('Durchsucht nur normale Nachrichten, die in dieser entsperrten Sitzung geöffnet wurden, inklusive Dateinamen. Passwort- und Einmal-Nachrichten werden nie durchsucht oder gefiltert.',
        'Searches only normal messages opened in this unlocked session, including file names. Password and one-time messages are never searched or filtered.')}
    </AppText>
  </View>;
}

export function MessageSearchControls({ mode, value, onApply, english, disabled }: {
  mode: 'manage' | 'pills'; value: MessageSearchFilter; onApply: (value: MessageSearchFilter) => void; english: boolean; disabled?: boolean;
}) {
  const t: Tr = (de, en) => english ? en : de;
  const c = useColors(); const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState<MessageSearchFilter>(value);
  const [open, setOpen] = useState(false);
  const key = `${value.query}\u0000${value.kinds.join(',')}`;
  useEffect(() => { setDraft(value); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);

  if (mode === 'manage') {
    return <Details title={t('Suchen & Filtern', 'Search & filter')} testID="message-search-manage">
      <Editor draft={draft} setDraft={setDraft} t={t} disabled={disabled} />
      <View style={layout.row}>
        <View style={{ flex: 1 }}><Action testID="message-search-apply" icon="search" label={t('Anzeigen', 'Show')} disabled={disabled} onPress={() => onApply(normalize(draft))} /></View>
        <View style={{ flex: 1 }}><Action testID="message-search-reset" label={t('Zurücksetzen', 'Reset')} secondary disabled={disabled}
          onPress={() => { setDraft(EMPTY_MESSAGE_SEARCH); onApply(EMPTY_MESSAGE_SEARCH); }} /></View>
      </View>
    </Details>;
  }

  const query = value.query.trim();
  if (!query && value.kinds.length === 0) return null;
  const edit = () => { setDraft(value); setOpen(true); };
  const close = () => { setDraft(value); setOpen(false); };
  const pill = (id: string, icon: Icon, label: string, remove: () => void) =>
    <View key={id} style={{ flexDirection: 'row', alignItems: 'center', borderRadius: 999, borderWidth: 1, borderColor: c.border, backgroundColor: c.secondary, maxWidth: '100%' }}>
      <Pressable testID={`message-search-pill-${id}`} accessibilityRole="button" accessibilityLabel={`${label}. ${t('Filter bearbeiten', 'Edit filter')}`}
        disabled={disabled} onPress={edit}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingLeft: 12, paddingRight: 2, flexShrink: 1, opacity: disabled ? .4 : pressed ? .6 : 1 })}>
        <Feather name={icon} size={14} color={c.primary} />
        <AppText literal variant="small" numberOfLines={1} style={{ flexShrink: 1, fontWeight: '600' }}>{label}</AppText>
      </Pressable>
      <Pressable testID={`message-search-remove-${id}`} accessibilityRole="button" accessibilityLabel={`${label} ${t('entfernen', 'remove')}`}
        disabled={disabled} onPress={remove} hitSlop={4}
        style={({ pressed }) => ({ width: 40, minHeight: 44, alignItems: 'center', justifyContent: 'center', opacity: disabled ? .4 : pressed ? .5 : 1 })}>
        <Feather name="x" size={15} color={c.mutedForeground} />
      </Pressable>
    </View>;

  return <View testID="message-search-pills" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 14, paddingBottom: 8 }}>
    {!!query && pill('query', 'search', `\u201E${query}\u201C`, () => onApply({ ...value, query: '' }))}
    {KINDS.filter(k => value.kinds.includes(k.kind)).map(k =>
      pill(k.kind, k.icon, t(k.de, k.en), () => onApply({ ...value, kinds: value.kinds.filter(x => x !== k.kind) })))}
    <Modal visible={open} transparent animationType="fade" onRequestClose={close}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <View style={{ flex: 1, justifyContent: 'center', padding: 20, backgroundColor: 'rgba(0,0,0,0.5)',
          paddingTop: Platform.OS === 'web' ? 20 : insets.top + 20, paddingBottom: Platform.OS === 'web' ? 20 : insets.bottom + 20 }}>
          <View testID="message-search-modal" accessibilityViewIsModal style={{ width: '100%', maxWidth: 560, maxHeight: '100%', alignSelf: 'center',
            backgroundColor: c.card, borderColor: c.border, borderWidth: 1, borderRadius: 16, padding: 18 }}>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 14 }}>
              <AppText literal variant="title" accessibilityRole="header">{t('Suchen & Filtern', 'Search & filter')}</AppText>
              <Editor draft={draft} setDraft={setDraft} t={t} disabled={disabled} autoFocus />
              <View style={layout.row}>
                <View style={{ flex: 1 }}><Action testID="message-search-modal-apply" label={t('Übernehmen', 'Apply')} disabled={disabled}
                  onPress={() => { onApply(normalize(draft)); setOpen(false); }} /></View>
                <View style={{ flex: 1 }}><Action testID="message-search-modal-close" label={t('Schließen', 'Close')} secondary onPress={close} /></View>
              </View>
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  </View>;
}
