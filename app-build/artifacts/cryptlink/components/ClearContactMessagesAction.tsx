import React, { useEffect, useRef, useState } from 'react';
import { AppState, Modal, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { Action, AppText, Notice } from './ui';

export function ClearContactMessagesAction({ english, disabled, onConfirm }: {
  english: boolean; disabled: boolean; onConfirm: () => Promise<boolean>;
}) {
  const c = useColors();
  const [confirm, setConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [failed, setFailed] = useState(false);
  const inFlight = useRef(false);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') setConfirm(false);
    });
    return () => subscription.remove();
  }, []);
  const t = (de: string, en: string) => english ? en : de;
  const close = () => { if (!inFlight.current) setConfirm(false); };
  return <>
    <Action testID="contact-clear-messages" danger secondary icon="trash-2" disabled={disabled}
      label={t('Alle Nachrichten löschen', 'Delete all messages')} onPress={() => { setFailed(false); setConfirm(true); }} />
    <Modal visible={confirm} transparent animationType="fade" onRequestClose={close}>
      <View style={{ flex: 1, justifyContent: 'center', padding: 20, backgroundColor: '#000B' }}>
        <View testID="contact-clear-messages-modal" accessibilityViewIsModal
          style={{ width: '100%', maxWidth: 480, alignSelf: 'center', padding: 24, gap: 18,
            borderRadius: 24, backgroundColor: c.card, borderColor: c.border, borderWidth: 1 }}>
          <AppText literal variant="label" accessibilityRole="header">{t('Alle Nachrichten löschen?', 'Delete all messages?')}</AppText>
          <AppText literal>{t(
            'Alle gesendeten und empfangenen Nachrichten dieses Kontakts samt Anhängen werden auf diesem Gerät endgültig gelöscht. Kontakt und Kopplung bleiben erhalten. Kopien auf anderen Geräten bleiben unverändert.',
            'Permanently delete all sent and received messages and attachments for this contact on this device. The contact and pairing are kept. Copies on other devices are unchanged.')}</AppText>
          <Action testID="contact-clear-messages-confirm" danger busy={deleting} disabled={disabled || deleting}
            label={t('Endgültig löschen', 'Delete permanently')} onPress={() => {
              if (inFlight.current || disabled) return;
              inFlight.current = true;
              setFailed(false);
              setDeleting(true);
              void Promise.resolve().then(onConfirm).then(ok => {
                if (ok) setConfirm(false); else setFailed(true);
              }).catch(() => setFailed(true))
                .finally(() => { inFlight.current = false; setDeleting(false); });
            }} />
          {failed && <Notice error>{t('Löschen nicht vollständig abgeschlossen. Bereits gelöschte Nachrichten bleiben gelöscht. Erneut versuchen.',
            'Deletion did not finish. Messages already deleted remain deleted. Try again.')}</Notice>}
          <Action testID="contact-clear-messages-cancel" secondary disabled={deleting}
            label={t('Abbrechen', 'Cancel')} onPress={close} />
        </View>
      </View>
    </Modal>
  </>;
}
