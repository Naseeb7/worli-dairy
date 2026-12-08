import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { useSession } from '@/features/auth/session-context';
import { getSubscription, listProducts } from '@/features/consumer/api';
import { FREQUENCY_LABELS, WEEKDAY_LABELS } from '@/features/consumer/format';
import type { Product, Subscription } from '@/features/consumer/types';
import { useTheme } from '@/hooks/use-theme';
import { ConsumerSignInPrompt } from '@/components/consumer-sign-in-prompt';

export default function SubscriptionDetailScreen() {
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { accessToken } = useSession();
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!accessToken || !id) return;
    setLoading(true);
    setError('');
    try {
      const [detail, productList] = await Promise.all([
        getSubscription(accessToken, id),
        listProducts(),
      ]);
      setSubscription(detail);
      setProducts(productList);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load subscription details.');
    } finally {
      setLoading(false);
    }
  }, [accessToken, id]);

  useEffect(() => { void load(); }, [load]);

  if (!accessToken) return <ConsumerSignInPrompt title="Subscription details" />;
  if (loading) return <AppScreen><StatePanel kind="loading" title="Loading subscription" message="Getting subscription details." /></AppScreen>;
  if (error) return <AppScreen><Text variant="title">Subscription details</Text><StatePanel kind="error" title="Details could not load" message={error} /><ActionButton onPress={() => void load()} title="Try again" /></AppScreen>;
  if (!subscription) return <AppScreen><StatePanel title="Subscription unavailable" message="No subscription details were returned." /></AppScreen>;

  const product = products.find((item) => item._id === subscription.productId);
  const weekdays = subscription.weekdays?.map((day) => WEEKDAY_LABELS.find((item) => item.day === day)?.label ?? String(day)).join(', ');

  return (
    <AppScreen>
      <View style={styles.header}>
        <Text variant="title">Subscription details</Text>
        <Text style={{ color: theme.textSecondary }}>{product?.name ?? 'Product'}</Text>
      </View>
      <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <Text variant="heading">Plan</Text>
        <Text>Quantity: {subscription.quantity}</Text>
        <Text>Frequency: {FREQUENCY_LABELS[subscription.frequency]}</Text>
        {weekdays ? <Text>Weekdays: {weekdays}</Text> : null}
        <Text>Start date: {subscription.startDate}</Text>
        <Text>Status: {subscription.status}</Text>
      </View>
      <StatePanel title="Schedule changes pending integration" message="Pause, skip, cancellation, and delivery-calendar actions are outside this phase." />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.two, paddingTop: Spacing.two },
  card: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
});
