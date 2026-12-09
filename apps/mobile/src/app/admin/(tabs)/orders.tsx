import { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import type { OrderContract } from '@worli-dairy/shared';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { cancelOrder, getAdminBusinessSettings, listOrdersForDate } from '@/features/admin/api';
import { DeliveryActionHistory } from '@/features/admin/delivery-action-history';
import { formatRupees, isValidDate } from '@/features/consumer/format';
import { useTheme } from '@/hooks/use-theme';
import { displayLabel } from '@/features/display-labels';
import { addBusinessCalendarDays, businessDateAt } from '@/features/business-date';
import { DateField } from '@/components/ui/date-field';

export default function AdminOrders() {
  const theme = useTheme();
  const { accessToken, signOut } = useSession();
  const [deliveryDate, setDeliveryDate] = useState('');
  const [loadedDate, setLoadedDate] = useState('');
  const [orders, setOrders] = useState<OrderContract[]>([]);
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [cancelReasons, setCancelReasons] = useState<Record<string, string>>({});
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [businessDateError, setBusinessDateError] = useState('');

  const loadOrders = useCallback(async (date: string, pull = false) => {
    if (!accessToken) return;
    if (!isValidDate(date)) {
      setError('Enter a valid delivery date in YYYY-MM-DD format.');
      return;
    }
    if (pull) setRefreshing(true); else setLoading(true);
    setError('');
    setFeedback('');
    try {
      setOrders(await listOrdersForDate(accessToken, date));
      setLoadedDate(date);
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load orders for this date.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [accessToken, signOut]);

  useEffect(() => {
    if (!accessToken) return;
    let active = true;
    void getAdminBusinessSettings(accessToken).then((settings) => {
      if (!active) return;
      const tomorrow = addBusinessCalendarDays(businessDateAt(new Date(), settings.timezone), 1);
      setDeliveryDate(tomorrow);
      void loadOrders(tomorrow);
    }).catch((cause) => {
      if (!active) return;
      if (isUnauthorizedError(cause)) signOut();
      setBusinessDateError(cause instanceof Error ? cause.message : 'Could not load the configured business timezone. Choose a date manually.');
    });
    return () => { active = false; };
  }, [accessToken, loadOrders, signOut]);

  async function submitCancellation(order: OrderContract) {
    if (!accessToken || !loadedDate || busyOrderId) return;
    const reason = (cancelReasons[order.id] ?? '').trim();
    if (!reason || reason.length > 500) {
      setError('Enter a cancellation reason between 1 and 500 characters.');
      return;
    }
    setBusyOrderId(order.id);
    setError('');
    setFeedback('');
    try {
      // The raw mutation body is deliberately ignored. Only the refreshed OrderContract is rendered.
      await cancelOrder(accessToken, order.id, reason);
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Cancellation could not be confirmed. Refresh the selected date before retrying.');
      setBusyOrderId(null);
      return;
    }

    try {
      const refreshedOrders = await listOrdersForDate(accessToken, loadedDate);
      setOrders(refreshedOrders);
      setConfirmCancelId(null);
      setCancelReasons((current) => ({ ...current, [order.id]: '' }));
      const refreshedOrder = refreshedOrders.find((item) => item.id === order.id);
      if (!refreshedOrder) {
        setFeedback('Cancellation request was accepted. The order no longer appears in the refreshed date list.');
      } else if (refreshedOrder.status === 'cancelled') {
        setFeedback(`Order status refreshed as cancelled${refreshedOrder.cancellationReason ? ` · ${refreshedOrder.cancellationReason}` : ''}.`);
      } else {
        setFeedback(`Cancellation request was accepted. Refreshed status: ${displayLabel(refreshedOrder.status)}.`);
      }
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(`Cancellation request was accepted, but the selected date could not be refreshed${cause instanceof Error ? `: ${cause.message}` : '.'}`);
    } finally {
      setBusyOrderId(null);
    }
  }

  return (
    <AppScreen scroll={false}>
      <Text style={{ color: theme.textSecondary }}>Select a delivery date to view orders for that day.</Text>
      <View style={styles.dateRow}>
        <DateField label="Delivery date" value={deliveryDate} onChange={setDeliveryDate} allowPast />
        <ActionButton title={loading ? 'Loading…' : 'Load date'} disabled={loading || refreshing} onPress={() => void loadOrders(deliveryDate.trim())} />
      </View>
      {businessDateError ? <StatePanel kind="error" title="Business date unavailable" message={`${businessDateError} You can still select another date.`} /> : null}
      {deliveryDate.length > 0 && !isValidDate(deliveryDate.trim()) ? <Text style={{ color: theme.danger }}>Enter an existing calendar date as YYYY-MM-DD.</Text> : null}
      {loadedDate ? <Text style={{ color: theme.textSecondary }}>Orders for {loadedDate}</Text> : null}
      {error ? <StatePanel kind="error" title="Order request needs attention" message={error} /> : null}
      {feedback ? <StatePanel kind="success" title="Order update" message={feedback} /> : null}
      {!loadedDate && !loading ? <StatePanel title="Choose a delivery date" message="Orders load only after you enter and submit a valid YYYY-MM-DD date." /> : null}
      {loading ? <StatePanel kind="loading" title="Loading orders" message={`Fetching orders for ${deliveryDate}.`} /> : null}
      {loadedDate && !loading ? (
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadOrders(loadedDate, true)} />} contentContainerStyle={styles.list}>
          {orders.length === 0 ? <StatePanel title="No orders for this date" message="There are no orders for the selected delivery date." /> : null}
          {orders.map((order) => {
            const expanded = expandedOrderId === order.id;
            const canRequestCancellation =
              order.status === 'scheduled' &&
              (order.deliveryStatus === 'open' || order.deliveryStatus === undefined);
            return (
              <View key={order.id} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
                <View style={styles.row}>
                  <View style={styles.grow}>
                    <Text variant="heading">Order {order.id}</Text>
                    <Text>{displayLabel(order.status)}{order.deliveryStatus ? ` · ${displayLabel(order.deliveryStatus)}` : ''}</Text>
                  </View>
                  <Text style={{ color: theme.primary, fontWeight: '700' }}>{formatRupees(order.totalAmountPaise)}</Text>
                </View>
                <Text variant="caption" style={{ color: theme.textSecondary }}>Delivery date {order.deliveryDate} · customer ID {order.userId}</Text>
                <ActionButton
                  title={expanded ? 'Hide order details' : 'View order details'}
                  style={{ backgroundColor: theme.backgroundSelected }}
                  onPress={() => setExpandedOrderId(expanded ? null : order.id)}
                />
                {expanded ? <View style={styles.details}>
                  <Text variant="heading">Items</Text>
                  {order.items.map((item) => <Text key={`${order.id}-${item.addOnId ?? item.subscriptionId}-${item.productId}`}>
                    {item.addOnId ? 'Add-on' : 'Subscription'} · {item.productName} · {item.subscriptionQuantity} × {item.productQuantity} {item.productUnit} · {formatRupees(item.lineTotalPaise)}
                  </Text>)}
                  <Text>Total: {formatRupees(order.totalAmountPaise)}</Text>
                  {order.deliveredAt ? <Text>Delivered at {new Date(order.deliveredAt).toLocaleString()}</Text> : null}
                  {order.notDeliveredReason ? <Text>Delivery reason: {order.notDeliveredReason}</Text> : null}
                  {order.routeName ? <Text>Route: {order.routeName}{order.routeStopOrder ? ` · stop ${order.routeStopOrder}` : ''}</Text> : null}
                  {order.assignedRiderId ? <Text>Rider ID: {order.assignedRiderId}</Text> : null}
                  {order.cancellationReason ? <Text>Cancellation reason: {order.cancellationReason}</Text> : null}
                  {order.cancelledAt ? <Text>Cancelled at {new Date(order.cancelledAt).toLocaleString()}</Text> : null}
                  <DeliveryActionHistory orderId={order.id} />
                  {canRequestCancellation ? <View style={[styles.cancel, { borderTopColor: theme.border }]}>
                    <Text variant="heading">Cancel scheduled order</Text>
                    <Text style={{ color: theme.textSecondary }}>Cancellation is available only for eligible scheduled orders.</Text>
                    <TextInput
                      accessibilityLabel={`Cancellation reason for order ${order.id}`}
                      maxLength={500}
                      multiline
                      onChangeText={(value) => setCancelReasons((current) => ({ ...current, [order.id]: value }))}
                      placeholder="Required reason (up to 500 characters)"
                      placeholderTextColor={theme.textSecondary}
                      style={[styles.input, styles.reason, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]}
                      value={cancelReasons[order.id] ?? ''}
                    />
                    {confirmCancelId === order.id ? <View style={styles.confirm}>
                      <Text>Confirm sending this cancellation request?</Text>
                      <ActionButton title={busyOrderId === order.id ? 'Submitting…' : 'Confirm cancellation'} disabled={busyOrderId !== null || !(cancelReasons[order.id] ?? '').trim()} onPress={() => void submitCancellation(order)} />
                      <ActionButton title="Go back" disabled={busyOrderId !== null} style={{ backgroundColor: theme.backgroundSelected }} onPress={() => setConfirmCancelId(null)} />
                    </View> : <ActionButton title="Request cancellation" disabled={busyOrderId !== null} onPress={() => {
                      const reason = (cancelReasons[order.id] ?? '').trim();
                      if (!reason || reason.length > 500) setError('Enter a cancellation reason between 1 and 500 characters.');
                      else { setError(''); setConfirmCancelId(order.id); }
                    }} />}
                  </View> : null}
                </View> : null}
              </View>
            );
          })}
        </ScrollView>
      ) : null}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  dateRow: { gap: Spacing.two },
  input: { minHeight: 48, flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two },
  reason: { minHeight: 84, textAlignVertical: 'top' },
  list: { gap: Spacing.three, paddingBottom: Spacing.five },
  card: { borderWidth: 1, borderRadius: 14, padding: Spacing.three, gap: Spacing.two },
  row: { flexDirection: 'row', gap: Spacing.two, alignItems: 'center' },
  grow: { flex: 1, gap: Spacing.one },
  details: { gap: Spacing.two },
  cancel: { borderTopWidth: 1, paddingTop: Spacing.three, gap: Spacing.two },
  confirm: { gap: Spacing.two },
});
