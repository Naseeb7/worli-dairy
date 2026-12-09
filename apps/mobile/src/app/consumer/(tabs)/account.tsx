import { useRouter, type Href } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { useSession } from '@/features/auth/session-context';
import { useTheme } from '@/hooks/use-theme';
import { ConsumerSignInPrompt } from '@/components/consumer-sign-in-prompt';

export default function ConsumerAccountScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { user, signOut } = useSession();

  function handleSignOut() {
    signOut();
    router.replace('/');
  }

  if (!user) return <ConsumerSignInPrompt title="Account" />;

  return (
    <AppScreen>
      <View style={styles.header}>
        <Text variant="title">Account</Text>
        <Text style={{ color: theme.textSecondary }}>Your profile</Text>
      </View>
      <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <Text variant="heading">{user.name}</Text>
        <Text>{user.phone}</Text>
      </View>
      <ActionButton title="Delivery instructions" onPress={() => router.push('/consumer/delivery-instructions' as Href)} />
      <ActionButton title="Delivery calendar" onPress={() => router.push('/consumer/delivery-calendar' as Href)} />
      <ActionButton title="Add-on history" onPress={() => router.push('/consumer/add-on-history' as Href)} />
      <ActionButton title="Sign out" onPress={handleSignOut} />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.two, paddingTop: Spacing.two },
  card: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
});
