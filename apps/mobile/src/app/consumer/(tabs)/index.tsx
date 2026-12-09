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
import { getConsumerRewardSummary, getConsumerUpcomingDelivery, getWallet, listProducts, listSubscriptions } from '@/features/consumer/api';
import type { Product, Subscription, Wallet } from '@/features/consumer/types';
import type { ConsumerRewardSummaryContract, ConsumerUpcomingDeliveryContract } from '@worli-dairy/shared';
import { useTheme } from '@/hooks/use-theme';
import { displayLabel } from '@/features/display-labels';

type HomeData = { wallet: Wallet; subscriptions: Subscription[]; products: Product[]; rewards: ConsumerRewardSummaryContract | null; upcomingDelivery: ConsumerUpcomingDeliveryContract | null };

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
      const [walletResult, subscriptionsResult, productsResult, rewardsResult, upcomingResult] = await Promise.allSettled([
        getWallet(accessToken),
        listSubscriptions(accessToken),
        listProducts(),
        getConsumerRewardSummary(accessToken),
        getConsumerUpcomingDelivery(accessToken),
      ]);
      if (walletResult.status === 'rejected') throw walletResult.reason;
      if (subscriptionsResult.status === 'rejected') throw subscriptionsResult.reason;
      if (productsResult.status === 'rejected') throw productsResult.reason;
      if (upcomingResult.status === 'rejected' && isUnauthorizedError(upcomingResult.reason)) signOut();
      setData({
        wallet: walletResult.value,
        subscriptions: subscriptionsResult.value,
        products: productsResult.value,
        rewards: rewardsResult.status === 'fulfilled' ? rewardsResult.value : null,
        upcomingDelivery: upcomingResult.status === 'fulfilled' ? upcomingResult.value : null,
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
        <Text variant="heading">Upcoming delivery</Text>
        {data.upcomingDelivery ? <>
          {data.upcomingDelivery.deliveryDate ? <Text style={{ color: theme.textSecondary }}>{relativeDeliveryDateLabel(data.upcomingDelivery.businessDate, data.upcomingDelivery.deliveryDate)} · {formatBusinessDate(data.upcomingDelivery.deliveryDate)}</Text> : <Text style={{ color: theme.textSecondary }}>No upcoming delivery is scheduled.</Text>}
          {data.upcomingDelivery.entries.map((entry, index) => (
            <View key={`${entry.orderId ?? 'entry'}:${index}`} style={[styles.deliveryEntry, { borderTopColor: theme.border }]}>
              <Text style={{ color: deliveryStatusColor(entry.status, theme) }}>{deliveryStatusLabel(entry.status)}</Text>
              {entry.items?.map((item, itemIndex) => <Text key={`${item.productId}:${itemIndex}`}>{item.productName} · {item.quantity} {item.unit}</Text>)}
              {entry.reason ? <Text style={{ color: theme.textSecondary }}>Reason: {displayLabel(entry.reason)}</Text> : null}
              {entry.totalAmountPaise !== undefined ? <Text>Total: {formatRupees(entry.totalAmountPaise)}</Text> : null}
            </View>
          ))}
        </> : <Text style={{ color: theme.textSecondary }}>Upcoming delivery is temporarily unavailable. Pull to refresh to try again.</Text>}
        <Link href={'/consumer/delivery-calendar' as Href} asChild>
          <ActionButton title="View delivery calendar" style={StyleSheet.flatten(styles.secondaryButton)} />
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
  deliveryEntry: { gap: Spacing.one, paddingVertical: Spacing.two, borderTopWidth: StyleSheet.hairlineWidth },
});

function formatBusinessDate(date: string): string {
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00.000Z`));
}

function deliveryStatusLabel(status: ConsumerUpcomingDeliveryContract['entries'][number]['status']): string {
  return ({
    upcoming: 'Upcoming', pending_review: 'Pending review · unconfirmed', delivered: 'Delivered',
    skipped: 'Skipped', not_delivered: 'Not delivered', cancelled: 'Cancelled',
  } as const)[status];
}

function deliveryStatusColor(status: ConsumerUpcomingDeliveryContract['entries'][number]['status'], theme: ReturnType<typeof useTheme>): string {
  if (status === 'delivered') return theme.success;
  if (status === 'not_delivered' || status === 'cancelled') return theme.danger;
  if (status === 'pending_review') return theme.warning;
  return theme.info;
}

function relativeDeliveryDateLabel(businessDate: string, deliveryDate: string): string {
  const difference = (Date.parse(`${deliveryDate}T00:00:00.000Z`) - Date.parse(`${businessDate}T00:00:00.000Z`)) / 86_400_000;
  if (difference === 0) return 'Today';
  if (difference === 1) return 'Tomorrow';
  if (difference === 2) return 'Day after tomorrow';
  return 'Upcoming';
}
