import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Link, useFocusEffect, type Href } from 'expo-router';

import type { AdminCustomerListItemContract } from '@worli-dairy/shared';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { listAdminCustomers } from '@/features/admin/api';
import { useTheme } from '@/hooks/use-theme';

export default function AdminCustomersScreen() {
  const theme = useTheme();
  const { accessToken, signOut } = useSession();
  const [customers, setCustomers] = useState<AdminCustomerListItemContract[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (pull = false) => {
    if (!accessToken) {
      setError('An Admin session is required to load customers.');
      setLoading(false);
      return;
    }
    if (pull) setRefreshing(true); else setLoading(true);
    setError('');
    try {
      setCustomers(await listAdminCustomers(accessToken));
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load customers.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [accessToken, signOut]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  return (
    <AppScreen scroll={false}>
      <Text variant="title">Customers</Text>
      {loading ? <StatePanel kind="loading" title="Loading customers" message="Fetching the Admin customer list." /> : null}
      {!loading && error ? <StatePanel kind="error" title="Customers could not load" message={error} /> : null}
      {!loading && error ? <ActionButton title="Try again" onPress={() => void load()} /> : null}
      {!loading && !error ? (
        <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />} contentContainerStyle={styles.list}>
          {customers.length === 0 ? <StatePanel title="No customers" message="The backend returned no Consumer accounts." /> : customers.map((customer) => (
            <Link key={customer.id} href={{ pathname: '/admin/customer/[id]', params: { id: customer.id } } as unknown as Href} asChild>
              <ActionButton title="View customer" style={StyleSheet.flatten([styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }])}>
                <View style={styles.cardContent}>
                  <Text variant="heading">{customer.name}</Text>
                  <Text>{customer.phone}</Text>
                  <Text style={{ color: theme.textSecondary }}>{customer.isActive ? 'Active' : 'Inactive'}</Text>
                  {customer.address ? <Text style={{ color: theme.textSecondary }}>{customer.address}</Text> : null}
                  <Text style={{ color: theme.primary, fontWeight: '700' }}>View details</Text>
                </View>
              </ActionButton>
            </Link>
          ))}
        </ScrollView>
      ) : null}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.two, paddingBottom: Spacing.five },
  card: { minHeight: 100, alignItems: 'stretch', borderWidth: 1 },
  cardContent: { gap: Spacing.one },
});
