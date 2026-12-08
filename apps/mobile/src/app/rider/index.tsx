import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Link } from 'expo-router';

import type { DeliveryStopContract, RiderProductLoadContract, RiderRouteStartContract } from '@worli-dairy/shared';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { getTodayLoadSummary, listTodayDeliveries, startAssignedRoute } from '@/features/rider/api';
import { useTheme } from '@/hooks/use-theme';

export default function RiderHome() {
  const theme = useTheme();
  const { accessToken, signOut } = useSession();
  const [stops, setStops] = useState<DeliveryStopContract[]>([]);
  const [load, setLoad] = useState<RiderProductLoadContract[]>([]);
  const [routeStarts, setRouteStarts] = useState<Record<string, RiderRouteStartContract>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [startingRoute, setStartingRoute] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const refresh = useCallback(async (isPull = false) => {
    if (!accessToken) return;
    setError(null);
    if (isPull) setRefreshing(true); else setLoading(true);
    try {
      const [nextStops, nextLoad] = await Promise.all([
        listTodayDeliveries(accessToken),
        getTodayLoadSummary(accessToken),
      ]);
      setStops(nextStops);
      setLoad(nextLoad);
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load today’s route.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [accessToken, signOut]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function startRoute(routeId: string) {
    if (!accessToken || startingRoute) return;
    setStartingRoute(routeId);
    setActionMessage(null);
    try {
      const result = await startAssignedRoute(accessToken, routeId);
      setRouteStarts((current) => ({ ...current, [routeId]: result }));
      setActionMessage(`Route started at ${new Date(result.startedAt).toLocaleTimeString()}.`);
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setActionMessage(cause instanceof Error ? cause.message : 'Could not start the route.');
    } finally {
      setStartingRoute(null);
    }
  }

  const routes = new Map<string, { name: string; remaining: number }>();
  for (const stop of stops) {
    if (!stop.assignedRouteId) continue;
    const route = routes.get(stop.assignedRouteId) ?? { name: stop.routeName ?? stop.assignedRouteId, remaining: 0 };
    if (stop.deliveryStatus === 'open') route.remaining += 1;
    routes.set(stop.assignedRouteId, route);
  }

  return (
    <AppScreen scroll={false}>
      <Text variant="title">Rider overview</Text>
      <Text style={{ color: theme.textSecondary }}>Today’s assigned deliveries and product load.</Text>
      {loading ? <View style={styles.center}><ActivityIndicator /><Text>Loading today’s route…</Text></View> : null}
      {!loading && error ? <View style={styles.card}><Text style={{ color: theme.danger }}>{error}</Text><ActionButton title="Try again" onPress={() => void refresh()} /></View> : null}
      {!loading && !error ? (
        <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh(true)} />} contentContainerStyle={styles.list}>
          <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
            <Text variant="heading">Product load</Text>
            {load.length === 0 ? <Text style={{ color: theme.textSecondary }}>No products are assigned for today.</Text> : load.map((product) => (
              <Text key={product.productId}>{product.productName}: {product.quantity} {product.productUnit}</Text>
            ))}
          </View>
          <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
            <Text variant="heading">Assigned routes</Text>
            {routes.size === 0 ? <Text style={{ color: theme.textSecondary }}>No route assignment was returned for today. The current API requires an assigned route ID to start a route, so an empty route cannot be started here.</Text> : null}
            {[...routes.entries()].map(([routeId, route]) => (
              <View key={routeId} style={styles.route}>
                <View style={styles.grow}><Text>{route.name}</Text><Text variant="caption" style={{ color: theme.textSecondary }}>{route.remaining} open stops</Text></View>
                {routeStarts[routeId]
                  ? <Text style={{ color: theme.primary }}>Started {new Date(routeStarts[routeId].startedAt).toLocaleTimeString()}</Text>
                  : <ActionButton title={startingRoute === routeId ? 'Starting…' : 'Start route'} disabled={startingRoute !== null} onPress={() => void startRoute(routeId)} />}
              </View>
            ))}
            {actionMessage ? <Text style={{ color: theme.textSecondary }}>{actionMessage}</Text> : null}
          </View>
          <Link href="/rider/deliveries" asChild><ActionButton title="Open today’s deliveries" /></Link>
        </ScrollView>
      ) : null}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.three, paddingBottom: Spacing.five },
  center: { paddingVertical: Spacing.five, alignItems: 'center', gap: Spacing.two },
  card: { borderWidth: 1, borderRadius: 14, padding: Spacing.three, gap: Spacing.two },
  route: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  grow: { flex: 1, gap: Spacing.one },
});
