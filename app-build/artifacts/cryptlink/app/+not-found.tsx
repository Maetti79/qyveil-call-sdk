import { Link, Stack } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/ui';
import { useLanguage } from '@/providers/LanguageProvider';
import { useColors } from '@/hooks/useColors';

export default function NotFoundScreen() {
  const { t } = useLanguage();
  const colors = useColors();

  return (
    <>
      <Stack.Screen options={{ title: t('Oops!') }} />
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <Text variant="title" style={{ textAlign: 'center' }}>
          This screen doesn&apos;t exist.
        </Text>

        <Link href="/" style={styles.link}>
          <Text variant="label" style={{ color: colors.primary }}>
            Go to home screen!
          </Text>
        </Link>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 22,
  },
  link: {
    marginTop: 16,
    minHeight: 44,
    paddingVertical: 12,
  },
});
