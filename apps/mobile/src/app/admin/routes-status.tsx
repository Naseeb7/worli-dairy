import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect } from 'expo-router';

import type { AdminRouteDeliveryStatusContract } from '@worli-dairy/shared';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { getRouteDeliveryStatus } from '@/features/admin/api';
import { useTheme } from '@/hooks/use-theme';

export default function AdminRouteStatusScreen() {
  const theme = useTheme();
  const { accessToken, signOut } = useSession();
  const [status, setStatus] = useState<AdminRouteDeliveryStatusContract | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (pull = false) => {
    if (!accessToken) {
      setError('An Admin session is required to load route delivery status.');
      setLoading(false);
      return;
    }
    if (pull) setRefreshing(true); else setLoading(true);
    setError('');
    try {
      setStatus(await getRouteDeliveryStatus(accessToken));
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load route delivery status.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [accessToken, signOut]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  return (
    <AppScreen scroll={false}>
      <Text variant="title">Route delivery status</Text>
      {loading ? <StatePanel kind="loading" title="Loading route status" message="Fetching current business-date counts." /> : null}
      {!loading && error ? <StatePanel kind="error" title="Route status could not load" message={error} /> : null}
      {!loading && error ? <ActionButton title="Try again" onPress={() => void load()} /> : null}
      {!loading && !error && status ? (
        <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />} contentContainerStyle={styles.content}>
          <Text>Business date: {status.deliveryDate}</Text>
          <Text style={{ color: theme.textSecondary }}>Updated: {new Date(status.updatedAt).toLocaleString()}. Pull to refresh for a new backend response.</Text>
          {status.routes.length === 0 ? <StatePanel title="No routes returned" message="The backend returned no route rows for this business date." /> : status.routes.map((route) => (
            <View key={route.routeId} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
              <Text variant="heading">{route.routeName}</Text>
              {route.riderName ? <Text>Rider: {route.riderName}</Text> : null}
              <Text>Delivered: {route.delivered}</Text>
              <Text>Pending: {route.pending}</Text>
              <Text>Not delivered: {route.notDelivered}</Text>
            </View>
          ))}
        </ScrollView>
      ) : null}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  content: { gap: Spacing.three, paddingBottom: Spacing.five },
  card: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
});
