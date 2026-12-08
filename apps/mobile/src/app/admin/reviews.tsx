import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useFocusEffect } from 'expo-router';

import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { ApiClientError } from '@/services/api-client';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { listPendingDeliveryReviews, reviewDeliveryAction, type AdminDeliveryReview, type AdminReviewDecision } from '@/features/admin/api';
import { DeliveryActionHistory } from '@/features/admin/delivery-action-history';
import { formatRupees } from '@/features/consumer/format';
import { useTheme } from '@/hooks/use-theme';

type PendingDecision = { orderId: string; decision: AdminReviewDecision };

export default function AdminReviews() {
  const theme = useTheme();
  const { accessToken, signOut } = useSession();
  const [reviews, setReviews] = useState<AdminDeliveryReview[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [confirmation, setConfirmation] = useState<PendingDecision | null>(null);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  const fetchReviews = useCallback(async (): Promise<AdminDeliveryReview[]> => {
    if (!accessToken) return [];
    return listPendingDeliveryReviews(accessToken);
  }, [accessToken]);

  const load = useCallback(async (pull = false) => {
    if (pull) setRefreshing(true); else setLoading(true);
    setError('');
    try {
      setReviews(await fetchReviews());
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load pending delivery reviews.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [fetchReviews, signOut]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  async function refreshAfterMutation(): Promise<boolean> {
    try {
      setReviews(await fetchReviews());
      return true;
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error
        ? `The review request was answered, but the pending queue could not be refreshed: ${cause.message}`
        : 'The review request was answered, but the pending queue could not be refreshed.');
      return false;
    }
  }

  async function submitDecision(orderId: string, decision: AdminReviewDecision) {
    if (!accessToken || busyOrderId) return;
    const reason = (reasons[orderId] ?? '').trim();
    if (!reason || reason.length > 500) {
      setError('Enter a review reason between 1 and 500 characters.');
      return;
    }
    setBusyOrderId(orderId);
    setError('');
    setFeedback('');
    try {
      const response = await reviewDeliveryAction(accessToken, orderId, decision, reason);
      setConfirmation(null);
      const refreshed = await refreshAfterMutation();
      if (refreshed) {
        setFeedback(response.replayed
          ? 'The backend replayed the review response. The pending queue now reflects a fresh backend read.'
          : 'Review response received. The pending queue now reflects a fresh backend read.');
      }
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      const message = cause instanceof Error ? cause.message : 'Could not submit the review decision.';
      if (cause instanceof ApiClientError && cause.status === 409) {
        try {
          setReviews(await fetchReviews());
          setError(`${message} The pending queue was refreshed to show the current backend state.`);
        } catch (refreshCause) {
          if (isUnauthorizedError(refreshCause)) signOut();
          setError(`${message} The queue could not be refreshed${refreshCause instanceof Error ? `: ${refreshCause.message}` : '.'}`);
        }
      } else {
        setError(message);
      }
    } finally {
      setBusyOrderId(null);
    }
  }

  return (
    <AppScreen scroll={false}>
      <Text variant="title">Delivery reviews</Text>
      <Text style={{ color: theme.textSecondary }}>Review pending actions using the backend record and audit history.</Text>
      {loading ? <StatePanel kind="loading" title="Loading reviews" message="Fetching pending delivery actions." /> : null}
      {error ? <StatePanel kind="error" title="Review needs attention" message={error} /> : null}
      {feedback ? <StatePanel kind="success" title="Review update" message={feedback} /> : null}
      {!loading ? <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />} contentContainerStyle={styles.list}>
        {reviews.length === 0 && !error ? <StatePanel title="No pending reviews" message="The backend returned no actions awaiting review." /> : null}
        {reviews.map(({ action, order }) => {
          const reason = reasons[action.orderId] ?? '';
          const activeConfirmation = confirmation?.orderId === action.orderId;
          const busy = busyOrderId === action.orderId;
          return (
            <View key={action.id} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
              <Text variant="heading">{order ? order.customer.name : 'Order details unavailable'}</Text>
              <Text>Order {action.orderId} · {action.outcome === 'delivered' ? 'Delivered' : 'Not delivered'}</Text>
              <Text variant="caption" style={{ color: theme.textSecondary }}>Action {action.id}</Text>
              <Text>Action status: {action.status.replaceAll('_', ' ')}</Text>
              {order ? <>
                {order.customer.phone ? <Text>Phone: {order.customer.phone}</Text> : null}
                {order.customer.address ? <Text>Address: {order.customer.address}</Text> : null}
                {order.customer.deliveryInstructions ? <Text>Instructions: {order.customer.deliveryInstructions}</Text> : null}
                <Text>Total: {formatRupees(order.totalAmountPaise)} · Delivery date {order.deliveryDate}</Text>
                {order.items.map((item) => <Text key={`${order.orderId}-${item.productId}-${item.subscriptionId}`}>
                  {item.productName} · {item.subscriptionQuantity} × {item.productQuantity} {item.productUnit}
                </Text>)}
              </> : <Text style={{ color: theme.textSecondary }}>The review response has no associated order details. Action history remains available by order ID.</Text>}
              {action.reason ? <Text>Rider reason: {action.reason}</Text> : null}
              {action.riderId ? <Text variant="caption" style={{ color: theme.textSecondary }}>Rider ID: {action.riderId}</Text> : null}
              <Text variant="caption" style={{ color: theme.textSecondary }}>Server received: {new Date(action.serverReceivedAt).toLocaleString()}</Text>
              {action.deviceTimestamp ? <Text variant="caption" style={{ color: theme.textSecondary }}>Device timestamp: {new Date(action.deviceTimestamp).toLocaleString()}</Text> : null}
              {action.gps ? <Text variant="caption" style={{ color: theme.textSecondary }}>
                Device-reported GPS evidence: {action.gps.latitude}, {action.gps.longitude}
                {action.gps.accuracyMeters === undefined ? '' : ` · reported accuracy ${action.gps.accuracyMeters} m`}
                . Evidence only; no geofence or GPS accuracy validation is implied.
              </Text> : null}
              <DeliveryActionHistory orderId={action.orderId} />
              <TextInput
                accessibilityLabel={`Review reason for order ${action.orderId}`}
                maxLength={500}
                multiline
                onChangeText={(value) => setReasons((current) => ({ ...current, [action.orderId]: value }))}
                placeholder="Required review reason (up to 500 characters)"
                placeholderTextColor={theme.textSecondary}
                style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]}
                value={reason}
              />
              {activeConfirmation ? <View style={styles.confirm}>
                <Text>Confirm {confirmation.decision} for this pending review?</Text>
                <ActionButton title={busy ? 'Submitting…' : `Confirm ${confirmation.decision}`} disabled={busyOrderId !== null || !reason.trim()} onPress={() => void submitDecision(action.orderId, confirmation.decision)} />
                <ActionButton title="Go back" disabled={busyOrderId !== null} style={{ backgroundColor: theme.backgroundSelected }} onPress={() => setConfirmation(null)} />
              </View> : <View style={styles.buttons}>
                <ActionButton title="Approve" disabled={busyOrderId !== null} onPress={() => chooseDecision(action.orderId, 'approved', reason, setError, setConfirmation)} />
                <ActionButton title="Reject" disabled={busyOrderId !== null} style={{ backgroundColor: theme.danger }} onPress={() => chooseDecision(action.orderId, 'rejected', reason, setError, setConfirmation)} />
              </View>}
            </View>
          );
        })}
      </ScrollView> : null}
    </AppScreen>
  );
}

function chooseDecision(
  orderId: string,
  decision: AdminReviewDecision,
  reason: string,
  setError: (message: string) => void,
  setConfirmation: (confirmation: PendingDecision | null) => void,
) {
  const trimmed = reason.trim();
  if (!trimmed || trimmed.length > 500) {
    setError('Enter a review reason between 1 and 500 characters before choosing a decision.');
    return;
  }
  setError('');
  setConfirmation({ orderId, decision });
}

const styles = StyleSheet.create({
  list: { gap: Spacing.three, paddingBottom: Spacing.five },
  card: { borderWidth: 1, borderRadius: 14, padding: Spacing.three, gap: Spacing.two },
  input: { minHeight: 84, textAlignVertical: 'top', borderWidth: 1, borderRadius: 10, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two },
  confirm: { gap: Spacing.two },
  buttons: { flexDirection: 'row', gap: Spacing.two },
});
