import React, { useState } from 'react';
import { Alert, Platform, Pressable } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { AppText, Notice } from './ui';
import { useColors } from '@/hooks/useColors';

export function FileExportAction({ english, onExport }: { english: boolean; onExport: () => Promise<void> }) {
  const colors = useColors();
  const [busy, setBusy] = useState(false), [error, setError] = useState(false);
  async function open() {
    if (busy) return;
    setBusy(true); setError(false);
    const message = english
      ? 'Saving or opening in another app exports a decrypted copy. Qyveil cannot delete that copy or enforce one-time viewing there. Only open files from contacts you trust.'
      : 'Beim Speichern oder Öffnen in einer anderen App entsteht eine entschlüsselte Kopie. Qyveil kann diese nicht löschen oder dort eine Einmalanzeige erzwingen. Öffne nur Dateien vertrauenswürdiger Kontakte.';
    try {
      const confirmed = Platform.OS === 'web' ? window.confirm(message) : await new Promise<boolean>(resolve => {
        Alert.alert(english ? 'Export file?' : 'Datei exportieren?', message, [
          { text: english ? 'Cancel' : 'Abbrechen', style: 'cancel', onPress: () => resolve(false) },
          { text: english ? 'Continue' : 'Fortfahren', onPress: () => resolve(true) },
        ], { cancelable: true, onDismiss: () => resolve(false) });
      });
      if (confirmed) await onExport();
    } catch { setError(true); } finally { setBusy(false); }
  }
  return <>
    <Pressable testID="message-export-file" accessibilityRole="button" disabled={busy}
      onPress={event => { event.stopPropagation(); void open(); }}
      style={{ flexDirection: 'row', gap: 8, minHeight: 44, alignItems: 'center', opacity: busy ? .5 : 1 }}>
      <Feather name="download" size={18} color={colors.primary} />
      <AppText literal>{english ? 'Save as…' : 'Speichern unter …'}</AppText>
    </Pressable>
    {error && <Notice error>{english ? 'Export failed or message no longer visible. Open it again if available.' : 'Export fehlgeschlagen oder Nachricht nicht mehr sichtbar. Falls verfügbar, erneut öffnen.'}</Notice>}
  </>;
}
