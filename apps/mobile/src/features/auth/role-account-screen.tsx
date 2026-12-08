import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { useSession } from './session-context';
import { useTheme } from '@/hooks/use-theme';

export function RoleAccountScreen({ title }: { title: string }) {
  const theme = useTheme();
  const router = useRouter();
  const { user, signOut } = useSession();

  function handleSignOut() {
    signOut();
    router.replace('/');
  }

  if (!user) return null;

  return (
    <AppScreen>
      <View style={styles.header}>
        <Text variant="title">{title}</Text>
        <Text style={{ color: theme.textSecondary }}>Signed in account</Text>
      </View>
      <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <Text variant="heading">{user.name}</Text>
        <Text>{user.phone}</Text>
      </View>
      <ActionButton title="Sign out" onPress={handleSignOut} />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.two, paddingTop: Spacing.two },
  card: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
});
