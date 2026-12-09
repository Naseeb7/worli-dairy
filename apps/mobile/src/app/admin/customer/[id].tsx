import { useCallback, useState } from 'react';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import type { AdminCustomerDetailsContract } from '@worli-dairy/shared';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { getAdminCustomer } from '@/features/admin/api';
import { FREQUENCY_LABELS, formatRupees } from '@/features/consumer/format';
import { useTheme } from '@/hooks/use-theme';
import { displayLabel, displayPendingValue } from '@/features/display-labels';

export default function AdminCustomerDetailScreen() {
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { accessToken, signOut } = useSession();
  const [customer, setCustomer] = useState<AdminCustomerDetailsContract | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (pull = false) => {
    if (!accessToken) {
      setError('An Admin session is required to view customer details.');
      setLoading(false);
      return;
    }
    if (pull) setRefreshing(true); else setLoading(true);
    setError('');
    try {
      setCustomer(await getAdminCustomer(accessToken, id));
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load customer details.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [accessToken, id, signOut]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  return (
    <AppScreen scroll={false}>
      {loading ? <StatePanel kind="loading" title="Loading customer" message="Fetching customer, wallet and subscription details." /> : null}
      {!loading && error ? <StatePanel kind="error" title="Customer details could not load" message={error} /> : null}
      {!loading && error ? <ActionButton title="Try again" onPress={() => void load()} /> : null}
      {!loading && !error && customer ? (
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />} contentContainerStyle={styles.content}>
          <Text variant="title">{customer.name}</Text>
          <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
            <Text variant="heading">Customer</Text>
            <Text>Phone: {customer.phone}</Text>
            <Text>Status: {customer.isActive ? 'Active' : 'Inactive'}</Text>
            {customer.address ? <Text>Address: {customer.address}</Text> : null}
            {customer.deliveryInstructions ? <Text>Delivery instructions: {customer.deliveryInstructions}</Text> : null}
            <Text>Created: {new Date(customer.createdAt).toLocaleDateString()}</Text>
          </View>
          <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
            <Text variant="heading">Wallet balance</Text>
            <Text variant="title" style={{ color: theme.primary }}>{formatRupees(customer.walletBalancePaise)}</Text>
          </View>
          <Text variant="heading">Subscriptions</Text>
          {customer.subscriptions.length === 0 ? <StatePanel title="No subscriptions" message="This customer has no subscription history." /> : customer.subscriptions.map((subscription) => (
            <View key={subscription.id} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
              <Text variant="heading">{subscription.product?.name ?? `Product ${subscription.productId}`}</Text>
              <Text>{subscription.product ? `${subscription.product.quantity} ${subscription.product.unit} × ` : ''}{subscription.quantity} · {FREQUENCY_LABELS[subscription.frequency]}</Text>
              <Text>Status: {displayLabel(subscription.status)}</Text>
              <Text>Starts: {subscription.startDate}</Text>
              {subscription.weekdays ? <Text>Weekdays: {subscription.weekdays.join(', ')}</Text> : null}
              {subscription.product ? <Text>Current product price: {formatRupees(subscription.product.pricePaise)}</Text> : null}
              {subscription.pauseRanges.map((range, index) => <Text key={`${range.startDate}:${index}`}>Paused: {range.startDate} to {range.endDate}</Text>)}
              {subscription.skippedDates.length ? <Text>Skipped dates: {subscription.skippedDates.join(', ')}</Text> : null}
              {subscription.pendingChanges.map((change, index) => {
                const isCancellation = change.changes.status === 'cancelled';
                return <View key={`${change.effectiveDate}:${index}`} style={[styles.pending, { borderColor: theme.border, backgroundColor: theme.backgroundSelected }]}>
                  <Text style={{ color: isCancellation ? theme.danger : theme.text, fontWeight: '700' }}>
                    {isCancellation ? 'Pending cancellation' : 'Pending subscription changes'}
                  </Text>
                  <Text>Effective date: {change.effectiveDate}</Text>
                  {Object.entries(change.changes).map(([field, value]) => (
                    <Text key={field}>{pendingFieldLabel(field)}: {displayPendingValue(field, value)}</Text>
                  ))}
                </View>;
              })}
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
  pending: { padding: Spacing.two, borderWidth: 1, borderRadius: 10, gap: Spacing.one },
});

function pendingFieldLabel(field: string): string {
  const labels: Record<string, string> = {
    productId: 'Product ID', quantity: 'Quantity', frequency: 'Frequency', weekdays: 'Delivery days',
    startDate: 'Start date', status: 'Status', pauseRanges: 'Pause dates', skippedDates: 'Skipped dates',
  };
  return labels[field] ?? displayLabel(field);
}
