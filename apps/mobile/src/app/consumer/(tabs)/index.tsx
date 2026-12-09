import { Link, type Href } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';

import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { useSession } from '@/features/auth/session-context';
import { isUnauthorizedError } from '@/features/auth/api';
import { FREQUENCY_LABELS, formatRupees } from '@/features/consumer/format';
import { calculateDailySubscriptionCost } from '@/features/consumer/subscription-cost';
import { getConsumerRewardSummary, getWallet, listProducts, listSubscriptions } from '@/features/consumer/api';
import type { Product, Subscription, Wallet } from '@/features/consumer/types';
import type { ConsumerRewardSummaryContract } from '@worli-dairy/shared';
import { useTheme } from '@/hooks/use-theme';

type HomeData = { wallet: Wallet; subscriptions: Subscription[]; products: Product[]; rewards: ConsumerRewardSummaryContract | null };

export default function ConsumerHome() {
  const theme = useTheme();
  const { accessToken, signOut } = useSession();
  const [data, setData] = useState<HomeData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (pull = false) => {
    if (!accessToken) return;
    if (pull) setRefreshing(true); else setLoading(true);
    setError('');
    try {
      const [walletResult, subscriptionsResult, productsResult, rewardsResult] = await Promise.allSettled([
        getWallet(accessToken),
        listSubscriptions(accessToken),
        listProducts(),
        getConsumerRewardSummary(accessToken),
      ]);
      if (walletResult.status === 'rejected') throw walletResult.reason;
      if (subscriptionsResult.status === 'rejected') throw subscriptionsResult.reason;
      if (productsResult.status === 'rejected') throw productsResult.reason;
      setData({
        wallet: walletResult.value,
        subscriptions: subscriptionsResult.value,
        products: productsResult.value,
        rewards: rewardsResult.status === 'fulfilled' ? rewardsResult.value : null,
      });
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load your overview.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [accessToken, signOut]);

  useEffect(() => { void load(); }, [load]);

  const refreshControl = <RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />;

  if (loading) return <AppScreen refreshControl={refreshControl}><StatePanel kind="loading" title="Loading your home" message="Getting your wallet and subscriptions." /></AppScreen>;
  if (error) return <AppScreen refreshControl={refreshControl}><StatePanel kind="error" title="Home could not load" message={error} /><ActionButton onPress={() => void load()} title="Try again" /></AppScreen>;
  if (!data) return <AppScreen refreshControl={refreshControl}><StatePanel title="No overview available" message="Try again to load your account." /><ActionButton onPress={() => void load()} title="Try again" /></AppScreen>;

  const activeSubscriptions = data.subscriptions.filter((subscription) => subscription.status === 'active');
  const productById = new Map(data.products.filter((product) => product.isActive).map((product) => [product._id, product]));
  const dailySubscriptionCostPaise = calculateDailySubscriptionCost(activeSubscriptions, productById);
  const twoDaySubscriptionCostPaise = dailySubscriptionCostPaise === null ? null : dailySubscriptionCostPaise * 2;

  return (
    <AppScreen refreshControl={refreshControl}>
      <View style={styles.header}>
        <Text variant="caption" style={{ color: theme.primary, fontWeight: '700' }}>WORLI DAIRY</Text>
        <Text variant="title">Good day</Text>
        <Text style={{ color: theme.textSecondary }}>Here is your Consumer overview.</Text>
      </View>

      <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <Text variant="heading">Wallet balance</Text>
        <Text variant="title" style={{ color: theme.primary }}>{formatRupees(data.wallet.balancePaise)}</Text>
        {twoDaySubscriptionCostPaise !== null && data.wallet.balancePaise < twoDaySubscriptionCostPaise ? (
          <Text accessibilityRole="alert" style={{ color: theme.danger }}>
            Your balance is below two days of subscription costs (about {formatRupees(Math.ceil(twoDaySubscriptionCostPaise))}).
          </Text>
        ) : null}
        <Link href="/consumer/wallet" asChild>
          <ActionButton title="View wallet" style={StyleSheet.flatten(styles.secondaryButton)} />
        </Link>
      </View>

      <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <Text variant="heading">Active subscriptions</Text>
        <Text style={{ color: theme.textSecondary }}>{activeSubscriptions.length} active</Text>
        {activeSubscriptions.length === 0 ? (
          <Text style={{ color: theme.textSecondary }}>You do not have an active subscription yet.</Text>
        ) : activeSubscriptions.slice(0, 3).map((subscription) => {
          const product = productById.get(subscription.productId);
          return (
            <Text key={subscription._id}>
              {product?.name ?? 'Product'} · {subscription.quantity} · {FREQUENCY_LABELS[subscription.frequency]}
            </Text>
          );
        })}
        <Link href="/consumer/subscriptions" asChild>
          <ActionButton title="View subscriptions" style={StyleSheet.flatten(styles.secondaryButton)} />
        </Link>
      </View>

      <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <Text variant="heading">Delivery streak</Text>
        {data.rewards ? <>
          <Text variant="title" style={{ color: theme.primary }}>{data.rewards.currentStreak}</Text>
          <Text style={{ color: theme.textSecondary }}>
            {data.rewards.currentStreak === 0
              ? 'No successful delivery days in your current streak yet.'
              : 'Current consecutive successful delivery days'}
          </Text>
        </> : <Text style={{ color: theme.textSecondary }}>Streak temporarily unavailable.</Text>}
        <Link href={'/consumer/offers-rewards' as Href} asChild>
          <ActionButton title="View rewards progress" style={StyleSheet.flatten(styles.secondaryButton)} />
        </Link>
      </View>

      <Text variant="heading">Key actions</Text>
      <View style={styles.actions}>
        <Link href="/consumer/catalog" asChild><ActionButton title="Browse catalogue" /></Link>
        <Link href="/consumer/create-subscription" asChild><ActionButton title="Create subscription" /></Link>
        <Link href={'/consumer/add-on' as Href} asChild><ActionButton title="Schedule one-time add-on" /></Link>
        <Link href={'/consumer/add-on-history' as Href} asChild><ActionButton title="View add-on history" /></Link>
        <Link href={'/consumer/delivery-calendar' as Href} asChild><ActionButton title="Delivery calendar" /></Link>
        <Link href={'/consumer/offers-rewards' as Href} asChild><ActionButton title="Offers & rewards" /></Link>
      </View>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.two, paddingTop: Spacing.two },
  card: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
  actions: { gap: Spacing.two },
  secondaryButton: { minHeight: 44, alignSelf: 'flex-start' },
});
