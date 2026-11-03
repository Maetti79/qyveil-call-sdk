import React from 'react';
import { View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { unreadDescription } from '@/lib/unread-messages';
import { AppText } from './ui';

export function UnreadIndicator({ count, english, testID }: {
  count?: number; english: boolean; testID?: string;
}) {
  const c = useColors();
  if (count !== undefined && count <= 0) return null;
  const label = count === undefined
    ? (english ? 'Unread' : 'Ungelesen') : unreadDescription(count, english);
  return <View testID={testID} accessible accessibilityLabel={label} style={{
    minWidth: 26, minHeight: 26, paddingHorizontal: 8, paddingVertical: 3,
    borderRadius: 16, backgroundColor: c.receive,
    alignItems: 'center', justifyContent: 'center', flexShrink: 0,
  }}>
    <AppText literal variant="small" style={{ color: c.receiveForeground, fontWeight: '700' }}>
      {count === undefined ? label : String(count)}
    </AppText>
  </View>;
}
