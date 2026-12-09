import { Link } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export default function WelcomeScreen() {
  const theme = useTheme();
  return (
    <AppScreen>
      <View style={styles.content}>
        <Text variant="caption" style={{ color: theme.primary, fontWeight: '700', letterSpacing: 1.2 }}>WORLI DAIRY</Text>
        <Text variant="title" style={{ color: theme.text }}>Welcome</Text>
        <Text style={{ color: theme.textSecondary }}>Sign in to continue to your Worli Dairy account.</Text>
        <Link href="/sign-in" replace asChild>
          <ActionButton title="Sign in" />
        </Link>
      </View>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: 56, gap: Spacing.three },
});
