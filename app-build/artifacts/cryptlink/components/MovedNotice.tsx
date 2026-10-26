import React from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { Action, AppText, Notice, Screen, layout } from '@/components/ui';
import { useLanguage } from '@/providers/LanguageProvider';
import { useColors } from '@/hooks/useColors';

/** Guidance for retired entry points from the previous version. Never reads, imports or deletes data. */
export function MovedNotice({ kind }: { kind: 'message' | 'chat' | 'contact' }) {
  const { language } = useLanguage(); const en = language === 'en'; const c = useColors();
  const body = kind === 'message'
    ? (en ? 'This message was sent with an older Qyveil version and can no longer be opened. Ask the sender to add you again in Qyveil, then send it again.'
      : 'Diese Nachricht stammt aus einer älteren Qyveil-Version und lässt sich nicht mehr öffnen. Bitte die Person, dich in Qyveil neu hinzuzufügen und die Nachricht erneut zu senden.')
    : (en ? 'Conversations from the older version have been retired. Nothing was deleted. To keep writing, meet the person and add them again by scanning each other’s codes.'
      : 'Gespräche aus der älteren Version wurden eingestellt. Nichts wurde gelöscht. Zum Weiterschreiben die Person treffen und gegenseitig die Codes scannen.');
  return <Screen title="Qyveil" literalTitle back>
    <View style={[layout.page, { paddingTop: 12 }]}>
      <AppText literal variant="title" style={{ fontSize: 24, lineHeight: 31 }}>{en ? 'This moved' : 'Das ist umgezogen'}</AppText>
      <AppText literal style={{ color: c.mutedForeground }}>{body}</AppText>
      <Notice>{en ? 'Links from older versions can never add someone. Contacts are only added by scanning directly from the other person’s phone.'
        : 'Links aus älteren Versionen fügen nie jemanden hinzu. Kontakte werden nur per Scan direkt vom Telefon der anderen Person hinzugefügt.'}</Notice>
      <Action testID="moved-go-connections" label={en ? 'Go to Connections' : 'Zu Verbindungen'} icon="arrow-right" onPress={() => router.replace('/')} />
    </View>
  </Screen>;
}
