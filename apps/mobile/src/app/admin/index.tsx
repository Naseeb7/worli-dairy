import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { listPendingDeliveryReviews, type AdminDeliveryReview } from '@/features/admin/api';
import { useTheme } from '@/hooks/use-theme';

export default function AdminHome() {
  const theme = useTheme();
  const router = useRouter();
  const { accessToken, signOut } = useSession();
  const [reviews, setReviews] = useState<AdminDeliveryReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (pull = false) => {
    if (!accessToken) return;
    if (pull) setRefreshing(true); else setLoading(true);
    setError('');
    try {
      setReviews(await listPendingDeliveryReviews(accessToken));
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load pending delivery reviews.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [accessToken, signOut]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  return (
    <AppScreen scroll={false}>
      <Text variant="title">Operations overview</Text>
      <Text style={{ color: theme.textSecondary }}>Pending delivery reviews returned by the backend.</Text>
      {loading ? <StatePanel kind="loading" title="Loading operations" message="Fetching pending delivery reviews." /> : null}
      {!loading && error ? <StatePanel kind="error" title="Overview could not load" message={error} /> : null}
      {!loading && error ? <ActionButton title="Try again" onPress={() => void load()} /> : null}
      {!loading && !error ? (
        <ScrollView
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />}
          contentContainerStyle={styles.content}
        >
          <View style={[styles.summary, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
            <Text variant="heading">Pending reviews</Text>
            <Text variant="title" style={{ color: theme.primary }}>{reviews.length}</Text>
            <Text style={{ color: theme.textSecondary }}>Count from the current pending review queue.</Text>
            <ActionButton title="Open delivery reviews" onPress={() => router.push('/admin/reviews' as Href)} />
          </View>
          {reviews.length === 0 ? <StatePanel title="No pending delivery reviews" message="The backend returned no actions awaiting review." /> : (
            <View style={styles.list}>
              {reviews.slice(0, 5).map(({ action, order }) => (
                <View key={action.id} style={[styles.review, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
                  <Text variant="heading">{order?.customer.name ?? 'Order details unavailable'}</Text>
                  <Text>Order {action.orderId} · {action.outcome === 'delivered' ? 'Delivered' : `Not delivered${action.reason ? `: ${action.reason}` : ''}`}</Text>
                  <Text variant="caption" style={{ color: theme.textSecondary }}>Received {new Date(action.serverReceivedAt).toLocaleString()}</Text>
                </View>
              ))}
            </View>
          )}
          <View style={styles.orders}>
            <Text variant="heading">Orders</Text>
            <Text style={{ color: theme.textSecondary }}>Choose a delivery date to load its orders. The app does not assume the device date is the business date.</Text>
            <ActionButton title="Open orders" onPress={() => router.push('/admin/orders')} />
          </View>
          <View style={styles.orders}>
            <Text variant="heading">Operations tools</Text>
            <ActionButton title="Tomorrow demand sheet" onPress={() => router.push('/admin/demand' as Href)} />
            <ActionButton title="Customers" onPress={() => router.push('/admin/customers' as Href)} />
            <ActionButton title="Create rider" onPress={() => router.push('/admin/riders' as Href)} />
            <ActionButton title="Route delivery status" onPress={() => router.push('/admin/routes-status' as Href)} />
            <ActionButton title="Route management" onPress={() => router.push('/admin/routes' as Href)} />
            <ActionButton title="Product catalogue" onPress={() => router.push('/admin/catalog')} />
            <ActionButton title="Offers" onPress={() => router.push('/admin/offers' as Href)} />
            <ActionButton title="Reward configuration" onPress={() => router.push('/admin/rewards' as Href)} />
            <ActionButton title="Business settings" onPress={() => router.push('/admin/settings' as Href)} />
          </View>
        </ScrollView>
      ) : null}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  content: { gap: Spacing.three, paddingBottom: Spacing.five },
  summary: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
  list: { gap: Spacing.two },
  review: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.one },
  orders: { gap: Spacing.two },
});
