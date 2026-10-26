import React from 'react';
import { View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { AppText } from './ui';
import { useColors } from '@/hooks/useColors';

/** Only facts confirmed by the reader; no assumptions from untrusted link metadata. */
export function MessageProtectionBadges({ oneTime, password, english }: { oneTime: boolean; password: boolean; english: boolean }) {
  const c = useColors();
  if (!oneTime && !password) return null;
  return <View testID="message-protection" style={{ gap: 4 }}>
    {oneTime && <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
      <Feather name="eye" size={14} color={c.mutedForeground} />
      <AppText literal variant="small" style={{ flex: 1 }}>{english ? 'View once' : 'Einmalansicht'}</AppText>
    </View>}
    {password && <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
      <Feather name="lock" size={14} color={c.mutedForeground} />
      <AppText literal variant="small" style={{ flex: 1 }}>{english ? 'Password protected' : 'Passwortgeschützt'}</AppText>
    </View>}
  </View>;
}
