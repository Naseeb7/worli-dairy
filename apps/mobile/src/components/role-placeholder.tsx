import { StyleSheet, View } from 'react-native';

import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import type { UserRole } from '@/types/api';
import { useTheme } from '@/hooks/use-theme';

const roleNames: Record<UserRole, string> = { consumer: 'Consumer', rider: 'Rider', admin: 'Admin' };

export function RolePlaceholder({ role, title, message }: { role: UserRole; title: string; message: string }) {
  const theme = useTheme();
  return (
    <AppScreen>
      <View style={styles.header}>
        <Text variant="caption" style={{ color: theme.primary, fontWeight: '700' }}>{roleNames[role].toUpperCase()} WORKSPACE</Text>
        <Text variant="title" style={{ color: theme.text }}>{title}</Text>
        <Text style={{ color: theme.textSecondary }}>{message}</Text>
      </View>
      <StatePanel title="Ready for integration" message="This screen is a placeholder. Connect an approved API workflow to show live data here." />
    </AppScreen>
  );
}

const styles = StyleSheet.create({ header: { gap: Spacing.two, paddingTop: Spacing.four, paddingBottom: Spacing.two } });
