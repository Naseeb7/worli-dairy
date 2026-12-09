import { Link, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';

import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { useSession } from '@/features/auth/session-context';
import { listProducts, listSubscriptions } from '@/features/consumer/api';
import { FREQUENCY_LABELS } from '@/features/consumer/format';
import type { Product, Subscription } from '@/features/consumer/types';
import { useTheme } from '@/hooks/use-theme';
import { ConsumerSignInPrompt } from '@/components/consumer-sign-in-prompt';
import { isUnauthorizedError } from '@/features/auth/api';

export default function ConsumerSubscriptionsScreen() {
  const theme = useTheme();
  const { accessToken, signOut } = useSession();
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const hasLoadedRef = useRef(false);

  const load = useCallback(async (refresh = false) => {
    if (!accessToken) return;
    if (refresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const [subscriptionList, productList] = await Promise.all([
        listSubscriptions(accessToken),
        listProducts(),
      ]);
      setSubscriptions(subscriptionList);
      setProducts(productList);
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load subscriptions.');
    } finally {
      hasLoadedRef.current = true;
      if (refresh) setRefreshing(false);
      else setLoading(false);
    }
  }, [accessToken, signOut]);

  useFocusEffect(useCallback(() => {
    void load(hasLoadedRef.current);
  }, [load]));

  if (!accessToken) return <ConsumerSignInPrompt title="Subscriptions" />;
  if (loading) return <AppScreen><StatePanel kind="loading" title="Loading subscriptions" message="Getting your subscriptions." /></AppScreen>;
  if (error && subscriptions.length === 0) return <AppScreen><Text variant="title">Subscriptions</Text><StatePanel kind="error" title="Subscriptions could not load" message={error} /><ActionButton onPress={() => void load()} title="Try again" /></AppScreen>;

  const productById = new Map(products.map((product) => [product._id, product]));
  return (
    <AppScreen refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />}>
      <View style={styles.header}>
        <Text variant="title">Subscriptions</Text>
        <Text style={{ color: theme.textSecondary }}>All current and past plans</Text>
      </View>
      <Link href="/consumer/create-subscription" asChild><ActionButton title="Create subscription" /></Link>
      {error ? <StatePanel kind="error" title="Refresh failed" message={error} /> : null}
      {subscriptions.length === 0 ? (
        <StatePanel title="No subscriptions yet" message="Browse the catalogue and create your first subscription." />
      ) : subscriptions.map((subscription) => {
        const product = productById.get(subscription.productId);
        return (
          <Link key={subscription._id} href={{ pathname: '/consumer/subscription/[id]', params: { id: subscription._id } }} asChild>
            <ActionButton title="View subscription" style={StyleSheet.flatten([styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }])}>
              <View style={styles.cardContent}>
                <Text variant="heading">{product?.name ?? 'Product'}</Text>
                <Text style={{ color: theme.textSecondary }}>{subscription.quantity} · {FREQUENCY_LABELS[subscription.frequency]}</Text>
                <Text style={{ color: theme.textSecondary }}>Status: {subscription.status.replace('_', ' ')}</Text>
                <Text style={{ color: theme.textSecondary }}>Starts {subscription.startDate}</Text>
                <Text style={{ color: theme.primary, fontWeight: '700' }}>View details</Text>
              </View>
            </ActionButton>
          </Link>
        );
      })}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.two, paddingTop: Spacing.two },
  card: { minHeight: 104, alignItems: 'stretch', borderWidth: 1 },
  cardContent: { gap: Spacing.one },
});
