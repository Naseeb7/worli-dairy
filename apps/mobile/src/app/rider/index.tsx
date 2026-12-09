import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Link } from 'expo-router';

import type { DeliveryStopContract, RiderAssignedRouteStateContract, RiderDeliveryWindowContract, RiderProductLoadContract } from '@worli-dairy/shared';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { getTodayAssignedRoutes, getTodayDeliveriesSnapshot, getTodayLoadSummary, startAssignedRoute } from '@/features/rider/api';
import { useTheme } from '@/hooks/use-theme';

const DELIVERY_WINDOW_FRESHNESS_MS = 30_000;

function deliveryWindowFreshnessMs(window: RiderDeliveryWindowContract): number {
  const closesAt = Date.parse(window.closesAt);
  const issuedAt = Date.parse(window.issuedAt);
  if (!Number.isFinite(closesAt) || !Number.isFinite(issuedAt)) return 0;
  return Math.min(DELIVERY_WINDOW_FRESHNESS_MS, Math.max(0, closesAt - issuedAt));
}

export default function RiderHome() {
  const theme = useTheme();
  const { accessToken, signOut } = useSession();
  const [stops, setStops] = useState<DeliveryStopContract[]>([]);
  const [load, setLoad] = useState<RiderProductLoadContract[]>([]);
  const [routes, setRoutes] = useState<RiderAssignedRouteStateContract[]>([]);
  const [deliveryWindow, setDeliveryWindow] = useState<RiderDeliveryWindowContract | null>(null);
  const [windowReceivedAt, setWindowReceivedAt] = useState<number | null>(null);
  const [windowExpired, setWindowExpired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [startingRoute, setStartingRoute] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const refresh = useCallback(async (isPull = false) => {
    if (!accessToken) return;
    setError(null);
    setDeliveryWindow(null);
    setWindowReceivedAt(null);
    setWindowExpired(false);
    if (isPull) setRefreshing(true); else setLoading(true);
    try {
      const [deliverySnapshot, nextLoad, nextRoutes] = await Promise.all([
        getTodayDeliveriesSnapshot(accessToken),
        getTodayLoadSummary(accessToken),
        getTodayAssignedRoutes(accessToken),
      ]);
      setStops(deliverySnapshot.stops);
      setLoad(nextLoad);
      setRoutes(nextRoutes);
      setDeliveryWindow(deliverySnapshot.deliveryWindow);
      setWindowReceivedAt(performance.now());
    } catch (cause) {
      setDeliveryWindow(null);
      setWindowReceivedAt(null);
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load today’s route.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [accessToken, signOut]);

  useEffect(() => {
    if (windowReceivedAt === null) return;
    const remaining = deliveryWindow
      ? Math.max(0, deliveryWindowFreshnessMs(deliveryWindow) - (performance.now() - windowReceivedAt))
      : 0;
    const timeout = setTimeout(() => setWindowExpired(true), remaining);
    return () => clearTimeout(timeout);
  }, [deliveryWindow, windowReceivedAt]);

  useEffect(() => { void refresh(); }, [refresh]);

  const canStartRoute = deliveryWindow !== null
    && deliveryWindow.state !== 'closed'
    && windowReceivedAt !== null
    && !windowExpired
    && performance.now() - windowReceivedAt <= deliveryWindowFreshnessMs(deliveryWindow);

  async function startRoute(routeId: string) {
    if (!accessToken || startingRoute) return;
    if (!canStartRoute) {
      setActionMessage(deliveryWindow?.state === 'closed'
        ? 'Route start is closed for today.'
        : 'The delivery window could not be verified. Refresh before starting the route.');
      return;
    }
    setStartingRoute(routeId);
    setActionMessage(null);
    try {
      const result = await startAssignedRoute(accessToken, routeId);
      setRoutes((current) => current.map((route) => route.routeId === routeId ? { ...route, startedAt: result.startedAt } : route));
      setActionMessage(`Route started at ${new Date(result.startedAt).toLocaleTimeString()}.`);
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setActionMessage(cause instanceof Error ? cause.message : 'Could not start the route.');
    } finally {
      setStartingRoute(null);
    }
  }

  const openStopsByRoute = new Map<string, number>();
  for (const stop of stops) {
    if (stop.assignedRouteId && stop.deliveryStatus === 'open') {
      openStopsByRoute.set(stop.assignedRouteId, (openStopsByRoute.get(stop.assignedRouteId) ?? 0) + 1);
    }
  }

  return (
    <AppScreen scroll={false}>
      <Text variant="title">Rider overview</Text>
      <Text style={{ color: theme.textSecondary }}>Today’s assigned deliveries and product load.</Text>
      {loading ? <View style={styles.center}><ActivityIndicator /><Text>Loading today’s route…</Text></View> : null}
      {!loading && error ? <View style={styles.card}><Text style={{ color: theme.danger }}>{error}</Text><ActionButton title="Try again" onPress={() => void refresh()} /></View> : null}
      {!loading && deliveryWindow?.state === 'closed' ? <Text style={{ color: theme.textSecondary }}>Route start is closed for today.</Text> : null}
      {!loading && (!deliveryWindow || windowExpired) ? <Text style={{ color: theme.textSecondary }}>The delivery window could not be verified. Refresh before starting a route.</Text> : null}
      {!loading && !error ? (
        <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh(true)} />} contentContainerStyle={styles.list}>
          <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
            <Text variant="heading">Product load</Text>
            {load.length === 0 ? <Text style={{ color: theme.textSecondary }}>No products are assigned for today.</Text> : load.map((product) => (
              <Text key={product.productId}>{product.productName}: {product.packageCount} {product.packageCount === 1 ? 'pack' : 'packs'} · {formatNetQuantity(product.quantity, product.productUnit)}</Text>
            ))}
          </View>
          <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
            <Text variant="heading">Assigned routes</Text>
            {routes.length === 0 ? <Text style={{ color: theme.textSecondary }}>No route assignment was returned for today.</Text> : null}
            {routes.map((route) => (
              <View key={route.routeId} style={styles.route}>
                <View style={styles.grow}><Text>{route.routeName}</Text><Text variant="caption" style={{ color: theme.textSecondary }}>{openStopsByRoute.get(route.routeId) ?? 0} open stops</Text></View>
                {route.startedAt
                  ? <Text style={{ color: theme.primary }}>Route started</Text>
                  : <ActionButton title={startingRoute === route.routeId ? 'Starting…' : 'Start route'} disabled={startingRoute !== null || refreshing || !canStartRoute} onPress={() => void startRoute(route.routeId)} />}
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

function formatNetQuantity(quantity: number, unit: string): string {
  const normalizedUnit = unit.trim().toLowerCase();
  if (normalizedUnit === 'g' && quantity >= 1000) return `${formatQuantity(quantity / 1000)} kg`;
  if (normalizedUnit === 'ml' && quantity >= 1000) return `${formatQuantity(quantity / 1000)} L`;
  return `${formatQuantity(quantity)} ${unit}`;
}

function formatQuantity(quantity: number): string {
  return Number.isInteger(quantity) ? String(quantity) : String(Number(quantity.toFixed(3)));
}

const styles = StyleSheet.create({
  list: { gap: Spacing.three, paddingBottom: Spacing.five },
  center: { paddingVertical: Spacing.five, alignItems: 'center', gap: Spacing.two },
  card: { borderWidth: 1, borderRadius: 14, padding: Spacing.three, gap: Spacing.two },
  route: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  grow: { flex: 1, gap: Spacing.one },
});
