import { Link, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { listProducts, listSubscriptions } from '@/features/consumer/api';
import { formatRupees } from '@/features/consumer/format';
import type { Product, Subscription } from '@/features/consumer/types';
import { useTheme } from '@/hooks/use-theme';

export default function ConsumerCatalogueScreen() {
  const theme = useTheme();
  const { accessToken, signOut } = useSession();
  const [products, setProducts] = useState<Product[]>([]);
  const [error, setError] = useState('');
  const [subscriptionError, setSubscriptionError] = useState('');
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [checkingSubscriptions, setCheckingSubscriptions] = useState(true);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (pull = false) => {
    if (pull) setRefreshing(true); else setLoading(true);
    setError('');
    setSubscriptionError('');
    setCheckingSubscriptions(true);
    try {
      setProducts(await listProducts());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load products.');
    }
    try {
      if (!accessToken) throw new Error('Sign in to check your subscription status.');
      const subscriptions: Subscription[] = await listSubscriptions(accessToken);
      setSubscriptions(subscriptions);
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setSubscriptions([]);
      setSubscriptionError(cause instanceof Error ? cause.message : 'Could not check subscription status.');
    } finally {
      setCheckingSubscriptions(false);
      setLoading(false);
      setRefreshing(false);
    }
  }, [accessToken, signOut]);

  const activeProductIds = useMemo(
    () => new Set(subscriptions.filter((item) => item.status === 'active').map((item) => item.productId)),
    [subscriptions],
  );

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  return (
    <AppScreen scroll={false}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />}
      >
        <View style={styles.header}>
          <Text variant="title">Catalogue</Text>
          <Text style={{ color: theme.textSecondary }}>Available dairy products</Text>
        </View>
        {loading ? <StatePanel kind="loading" title="Loading catalogue" message="Getting available products." /> : null}
        {!loading && error ? <StatePanel kind="error" title="Catalogue could not load" message={error} /> : null}
        {!loading && error && products.length === 0 ? <ActionButton onPress={() => void load()} title="Try again" /> : null}
        {!loading && !error && products.length === 0 ? <StatePanel title="No products available" message="There are no active products right now." /> : null}
        {!loading && subscriptionError ? <StatePanel kind="error" title="Subscription status unavailable" message={`${subscriptionError} Subscribe actions are disabled until this can be checked.`} /> : null}
        {!loading && subscriptionError ? <ActionButton onPress={() => void load(true)} title="Retry subscription status" /> : null}
        {!loading && products.map((product) => (
          <View key={product._id} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
            <View style={styles.productInfo}>
              <Text variant="heading">{product.name}</Text>
              <Text style={{ color: theme.textSecondary }}>{product.quantity} {product.unit}</Text>
              {product.description ? <Text style={{ color: theme.textSecondary }}>{product.description}</Text> : null}
              <Text style={{ color: theme.primary, fontWeight: '700' }}>{formatRupees(product.pricePaise)}</Text>
            </View>
            {checkingSubscriptions ? <ActionButton title="Checking subscription…" disabled />
              : subscriptionError ? <ActionButton title="Subscription status unavailable" disabled />
                : activeProductIds.has(product._id) ? <ActionButton title="Already subscribed" disabled />
                  : <Link href={{ pathname: '/consumer/create-subscription', params: { productId: product._id } }} asChild><ActionButton title="Subscribe" /></Link>}
            <Link href={{ pathname: '/consumer/add-on', params: { productId: product._id } } as unknown as Href} asChild>
              <ActionButton title="Order once" style={StyleSheet.flatten(styles.secondaryButton)} />
            </Link>
          </View>
        ))}
      </ScrollView>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, gap: Spacing.three, paddingBottom: Spacing.five },
  header: { gap: Spacing.two, paddingTop: Spacing.two },
  card: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.three },
  productInfo: { gap: Spacing.one },
  secondaryButton: { minHeight: 44 },
});
