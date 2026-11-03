import React, { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { Action, AppText, layout } from '@/components/ui';
import { useColors } from '@/hooks/useColors';
import { tokens } from '@/constants/colors';
import type { ScheduledDelivery } from '@/lib/transport/model';
import { useBackgroundAccess } from '@/lib/background-access';
import { backgroundScheduledAvailable } from '@/lib/transport/background-scheduled';

function formatWhen(ms: number, english: boolean): string {
  try {
    return new Date(ms).toLocaleString(english ? 'en-GB' : 'de-DE', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
    });
  } catch { return new Date(ms).toISOString().slice(0, 16).replace('T', ' '); }
}

export function ScheduledMessageStatus({ row, english, disabled, onCancel }: {
  row: ScheduledDelivery; english: boolean; disabled?: boolean; onCancel: () => void | Promise<void>;
}) {
  const c = useColors();
  const background = useBackgroundAccess();
  const [confirm, setConfirm] = useState(false);
  if (row.phase === 'released') return null;
  const tr = (de: string, en: string) => english ? en : de;
  const run = () => { setConfirm(false); void Promise.resolve().then(onCancel).catch(() => undefined); };

  if (row.phase === 'cancelled') {
    return <View testID="scheduled-message-status" accessibilityLiveRegion="polite" style={{ gap: 8 }}>
      <View style={layout.row}>
        <Feather name="x-circle" size={tokens.icon.md - 4} color={c.mutedForeground} />
        <AppText literal variant="small" style={{ flex: 1, color: c.mutedForeground }}>{tr('Storniert', 'Cancelled')}</AppText>
      </View>
      <Action testID="scheduled-message-cancel" secondary label={tr('Erneut entfernen', 'Retry removal')} icon="rotate-ccw"
        disabled={disabled} onPress={run} />
    </View>;
  }

  const when = formatWhen(row.notBefore, english);
  return <View testID="scheduled-message-status" style={{ gap: 8 }}>
    <View style={layout.row} accessible accessibilityLabel={`${tr('Geplant', 'Scheduled')}: ${when}`}>
      <Feather name="clock" size={tokens.icon.md - 4} color={c.primary} />
      <AppText literal variant="small" style={{ flex: 1, color: c.mutedForeground }}>
        {tr('Geplant', 'Scheduled')}: {when}
      </AppText>
    </View>
    <AppText literal variant="small" style={{ color: c.mutedForeground }}>
      {background.enabled && row.backgroundPrepared && backgroundScheduledAvailable()
        ? tr('Hintergrundversand mit gültiger Freigabe versuchen. iOS kann den Versand verzögern.',
          'Attempt background sending with valid authorization. iOS may delay sending.')
        : tr('Wird frühestens dann gesendet, wenn Qyveil entsperrt und geöffnet ist.', 'Sent no earlier than this, while Qyveil is unlocked and open.')}
    </AppText>
    <Action testID="scheduled-message-cancel" secondary danger label={tr('Stornieren', 'Cancel sending')} icon="x"
      disabled={disabled} onPress={() => setConfirm(true)} />
    {confirm && <Modal visible transparent animationType="fade" onRequestClose={() => setConfirm(false)}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1, justifyContent: 'center', backgroundColor: c.background + 'EE', padding: 20 }}>
        <View accessibilityViewIsModal style={{ width: '100%', maxWidth: 560, alignSelf: 'center', borderRadius: 20, padding: 20, gap: 16,
          borderWidth: 1, borderColor: c.border, backgroundColor: c.card }}>
          <AppText literal variant="label" accessibilityRole="header">{tr('Senden stornieren?', 'Cancel sending?')}</AppText>
          <AppText literal variant="small" style={{ color: c.mutedForeground }}>
            {tr('Die geplante Nachricht wird nicht gesendet.', 'The scheduled message will not be sent.')}
          </AppText>
          <Action testID="scheduled-message-confirm" danger label={tr('Stornieren', 'Cancel sending')} icon="x" disabled={disabled} onPress={run} />
          <Action secondary label={tr('Behalten', 'Keep')} onPress={() => setConfirm(false)} />
        </View>
      </KeyboardAvoidingView>
    </Modal>}
  </View>;
}
