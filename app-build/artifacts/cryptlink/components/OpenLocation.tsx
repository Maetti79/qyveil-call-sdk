import React, { useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { AppText, Notice, type Tone } from './ui';
import { useColors } from '@/hooks/useColors';

/** Mount only during an authorized read. The caller rechecks the read on tap. */
export function OpenLocation({ english, oneTime, onOpen, tone }: {
  english: boolean; oneTime: boolean; onOpen: () => Promise<void>; tone?: Tone;
}) {
  const c = useColors();
  const [error, setError] = useState(false);
  const pending = useRef(false);
  return <View style={{ gap: 4 }}>
    <Pressable testID="message-open-map" accessibilityRole="button"
      accessibilityLabel={english ? 'Open map' : 'Karte öffnen'}
      onPress={event => {
        event.stopPropagation();
        if (pending.current) return;
        pending.current = true; setError(false);
        void onOpen().catch(() => setError(true)).finally(() => { pending.current = false; });
      }}
      style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Feather name="map-pin" size={18} color={tone === 'receive' ? c.receive : c.primary} />
      <AppText literal>{english ? 'Open map' : 'Karte öffnen'}</AppText>
    </Pressable>
    {oneTime && <AppText literal variant="small">{english
      ? 'Opening a map passes the coordinates to the map provider. Qyveil cannot delete them there.'
      : 'Beim Öffnen erhält der Kartenanbieter die Koordinaten. Qyveil kann sie dort nicht löschen.'}</AppText>}
    {error && <Notice error>{english ? 'Map could not be opened.' : 'Karte konnte nicht geöffnet werden.'}</Notice>}
  </View>;
}
