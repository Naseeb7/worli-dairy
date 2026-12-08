import { Link } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { Text } from '@/components/ui/text';
import { USER_ROLES, type UserRole } from '@/types/api';
import { useTheme } from '@/hooks/use-theme';

const roleLabels: Record<UserRole, { title: string; description: string }> = {
  consumer: { title: 'Consumer', description: 'Manage your dairy subscription and account.' },
  rider: { title: 'Rider', description: 'Delivery tools will appear here when available.' },
  admin: { title: 'Admin', description: 'Manage operations with the available admin tools.' },
};
const rolePaths: Record<UserRole, '/consumer' | '/rider' | '/admin'> = {
  consumer: '/consumer',
  rider: '/rider',
  admin: '/admin',
};

export default function RoleEntryScreen() {
  const theme = useTheme();
  return (
    <AppScreen>
      <View style={styles.intro}>
        <Text variant="caption" style={{ color: theme.primary, fontWeight: '700', letterSpacing: 1.2 }}>WORLI DAIRY</Text>
        <Text variant="title" style={{ color: theme.text }}>Choose your workspace</Text>
        <Text style={{ color: theme.textSecondary }}>Role selection is a foundation placeholder until authentication is connected.</Text>
      </View>
      <View style={styles.roles}>
        {USER_ROLES.map((role) => (
          <Link key={role} href={rolePaths[role]} asChild>
            <ActionButton title={roleLabels[role].title} style={StyleSheet.flatten([styles.roleButton, { backgroundColor: theme.backgroundElement, borderColor: theme.border }])}>
              <View style={styles.roleContent}>
                <Text variant="heading" style={{ color: theme.text }}>{roleLabels[role].title}</Text>
                <Text style={{ color: theme.textSecondary }}>{roleLabels[role].description}</Text>
              </View>
            </ActionButton>
          </Link>
        ))}
      </View>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  intro: { paddingTop: 56, gap: 12 },
  roles: { gap: 12 },
  roleButton: { minHeight: 112, alignItems: 'stretch', borderWidth: 1 },
  roleContent: { gap: 6 },
});
