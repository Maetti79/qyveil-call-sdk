import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useLanguage } from '@/providers/LanguageProvider';
import { AppText, layout } from '@/components/ui';

/** Same compact, fixed navigation row as conversation/contact management. */
export function WalletNavigation({ onManage, onBack }: { onManage?: () => void; onBack?: () => void }) {
  const c = useColors();
  const { language } = useLanguage();
  const en = language === 'en';
  const label = en ? 'Manage' : 'Verwalten';
  return <View testID="wallet-navigation" style={[layout.row, st.row]}>
    <View style={{ flex: 1, minWidth: 0, alignItems: 'flex-start' }}>
      {onBack ? <Pressable testID="wallet-manage-back" accessibilityRole="button"
        accessibilityLabel={en ? 'Back to wallet' : 'Zurück zur Wallet'} onPress={onBack} hitSlop={8} style={st.link}>
        <Feather name="arrow-left" size={15} color={c.mutedForeground} />
        <AppText literal variant="small" style={{ color: c.mutedForeground }}>Wallet</AppText>
      </Pressable> : <AppText literal variant="small" style={{ color: c.mutedForeground }}>Wallet</AppText>}
    </View>
    {onManage ? <Pressable testID="wallet-manage" accessibilityRole="button" accessibilityLabel={label}
      onPress={onManage} hitSlop={8} style={[st.link, { justifyContent: 'flex-end' }]}>
      <AppText literal variant="small" style={{ color: c.mutedForeground, textAlign: 'right' }}>{label}</AppText>
      <Feather name="settings" size={15} color={c.mutedForeground} />
    </Pressable> : <AppText literal variant="small" accessibilityRole="header" style={{ color: c.mutedForeground }}>{label}</AppText>}
  </View>;
}

const st = StyleSheet.create({
  row: { justifyContent: 'space-between', paddingHorizontal: 18, paddingBottom: 12 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 },
});
