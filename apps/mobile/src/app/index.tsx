import { Link, useRouter } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';

import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { Text } from '@/components/ui/text';
import { StatePanel } from '@/components/ui/state-panel';
import { Spacing } from '@/constants/theme';
import { useSession } from '@/features/auth/session-context';
import { getWorkspacePath } from '@/features/auth/role-access';
import { useTheme } from '@/hooks/use-theme';

export default function WelcomeScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { isRestoring, user } = useSession();
  const workspacePath = getWorkspacePath(user?.role);

  useEffect(() => {
    if (!isRestoring && workspacePath) router.replace(workspacePath);
  }, [isRestoring, router, workspacePath]);

  if (isRestoring || workspacePath) return <AppScreen><StatePanel kind="loading" title="Restoring your session" message="Checking your account securely." /></AppScreen>;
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
