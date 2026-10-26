import React, { useEffect, useRef, useState } from 'react';
import { AppState, Modal, Platform, Pressable, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { Action, AppText, Notice } from './ui';
import { useColors } from '@/hooks/useColors';
import { appendLocation, locationMessage } from '@/lib/location-message';

export function LocationAttachment({ disabled, text, onChange, english, onImage, onFile, onVoice }: {
  disabled: boolean; text: string; onChange: (text: string) => void; english: boolean;
  onImage?: (source: 'library' | 'camera') => void;
  onFile?: () => void;
  onVoice?: () => void;
}) {
  const c = useColors();
  const t = (de: string, en: string) => english ? en : de;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const pendingImage = useRef<'library' | 'camera' | 'file' | 'voice' | null>(null);
  const voiceCallback = useRef(onVoice);
  voiceCallback.current = onVoice;
  const fileCallback = useRef(onFile);
  fileCallback.current = onFile;
  const imageCallback = useRef(onImage);
  imageCallback.current = onImage;
  const latest = useRef({ text, disabled, onChange });
  latest.current = { text, disabled, onChange };
  function close() { pendingImage.current = null; generation.current++; setOpen(false); setBusy(false); setError(''); }
  function launchPendingImage() {
    const source = pendingImage.current;
    pendingImage.current = null;
    if (source && !latest.current.disabled && AppState.currentState === 'active') {
      if (source === 'voice') voiceCallback.current?.();
      else if (source === 'file') fileCallback.current?.(); else imageCallback.current?.(source);
    }
  }
  function chooseImage(source: 'library' | 'camera' | 'file' | 'voice') {
    close();
    pendingImage.current = source;
    // UIKit cannot present the picker while the attachment controller dismisses.
    if (Platform.OS !== 'ios') launchPendingImage();
  }
  useEffect(() => () => { generation.current++; pendingImage.current = null; }, []);
  useEffect(() => { if (disabled) close(); }, [disabled]);
  useEffect(() => {
    // iOS permission sheets briefly make the app inactive; backgrounding cancels.
    const sub = AppState.addEventListener('change', state => { if (state === 'background') close(); });
    return () => sub.remove();
  }, []);
  async function insertLocation() {
    const mine = ++generation.current;
    const current = () => mine === generation.current && !latest.current.disabled;
    setBusy(true); setError('');
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!current()) return;
      if (permission.status !== 'granted') {
        setError(t('Standortzugriff nicht erlaubt. Du kannst ihn in den Systemeinstellungen freigeben.',
          'Location access denied. You can allow it in system settings.'));
        return;
      }
      const position = await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
        new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error('timeout')), 30000); }),
      ]);
      if (!current() || AppState.currentState !== 'active') return;
      const location = locationMessage(position.coords.latitude, position.coords.longitude, english);
      let next: string;
      try { next = appendLocation(latest.current.text, location); }
      catch {
        setError(t('Nicht genug Platz: Bitte den Nachrichtentext kürzen (max. 700 Zeichen).',
          'Not enough space: shorten the message (maximum 700 characters).'));
        return;
      }
      latest.current.onChange(next);
      close();
    } catch {
      if (current()) setError(t('Standort nicht verfügbar. Prüfe die Ortungsdienste und versuche es erneut.',
        'Location unavailable. Check location services and try again.'));
    } finally {
      if (timeout) clearTimeout(timeout);
      if (current()) setBusy(false);
    }
  }
  return <>
    <Pressable testID="message-attachment" accessibilityRole="button"
      accessibilityLabel={t('Anhang hinzufügen', 'Add attachment')} disabled={disabled}
      onPress={() => { setError(''); setOpen(true); }}
      style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', opacity: disabled ? .4 : 1 }}>
      <Feather name="paperclip" size={20} color={c.primary} />
    </Pressable>
    <Modal visible={open} transparent animationType="fade" onRequestClose={close} onDismiss={launchPendingImage}>
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, backgroundColor: c.background + 'DD' }}>
        <View accessibilityViewIsModal style={{ width: '100%', maxWidth: 380, backgroundColor: c.card, borderColor: c.border, borderWidth: 1, borderRadius: 20, padding: 20, gap: 16 }}>
          <AppText literal variant="label">{t('Anhang', 'Attachment')}</AppText>
          <AppText literal variant="small">{t(
            'Wähle ein Foto, nimm ein Foto auf oder füge deinen Standort als Kartenlink ein. Erst „Verschlüsseln“ sendet den Entwurf weiter. Kein Live-Tracking.',
            'Choose or take a photo, or insert your location as a map link. Tap Encrypt to process the draft. No live tracking.')}</AppText>
          <Action testID="message-attach-location" label={t('Standort senden', 'Send location')} icon="map-pin"
            busy={busy} disabled={busy || disabled} onPress={() => void insertLocation()} />
          {onVoice && <Action testID="message-attach-voice" label={t('Sprachnachricht aufnehmen', 'Record voice message')} icon="mic"
            disabled={busy || disabled} onPress={() => chooseImage('voice')} />}
          {onImage && <Action testID="message-attach-image" label={t('Foto auswählen', 'Choose photo')} icon="image"
            disabled={busy || disabled} onPress={() => chooseImage('library')} />}
          {onImage && <Action testID="message-attach-camera" label={t('Foto aufnehmen', 'Take photo')} icon="camera"
            disabled={busy || disabled} onPress={() => chooseImage('camera')} />}
          {onFile && <Action testID="message-attach-file" label={t('Datei auswählen · max. 1 MiB', 'Choose file · max. 1 MiB')} icon="file"
            disabled={busy || disabled} onPress={() => chooseImage('file')} />}
          {error ? <Notice error>{error}</Notice> : null}
          <Action label={t('Abbrechen', 'Cancel')} onPress={close} />
        </View>
      </View>
    </Modal>
  </>;
}
