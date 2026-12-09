import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Linking, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect } from 'expo-router';

import type { DeliveryStopContract, RiderDeliveryActionRequestContract, RiderNotDeliveredReason } from '@worli-dairy/shared';
import { RIDER_NOT_DELIVERED_REASONS } from '@worli-dairy/shared';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { getRiderActionQueue } from '@/features/rider/storage';
import { listTodayDeliveries, submitDeliveryAction } from '@/features/rider/api';
import { captureDeliveryEvidence } from '@/features/rider/location';
import { getStopMapsUrl } from '@/features/rider/navigation';
import { synchronizeRiderActions } from '@/features/rider/queue-sync';
import type { RiderActionQueueEntry } from '@/features/rider/action-queue';
import { useTheme } from '@/hooks/use-theme';

export default function RiderDeliveries() {
  const theme = useTheme();
  const { accessToken, user, signOut } = useSession();
  const [stops, setStops] = useState<DeliveryStopContract[]>([]);
  const [queue, setQueue] = useState<RiderActionQueueEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [navigationError, setNavigationError] = useState<{ orderId: string; message: string } | null>(null);

  const loadQueue = useCallback(async () => {
    if (!user) return;
    try {
      setQueue(await (await getRiderActionQueue()).listForRider(user.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not read saved delivery actions.');
    }
  }, [user]);

  const refresh = useCallback(async (isPull = false, sync = true, quiet = false, recoverNeedsAttention = false) => {
    if (!accessToken || !user) return;
    setError(null);
    if (isPull) setRefreshing(true); else if (!quiet) setLoading(true);
    try {
      const repository = await getRiderActionQueue();
      if (sync) {
        const result = await synchronizeRiderActions(
          repository,
          user.id,
          (orderId, request) => submitDeliveryAction(accessToken, orderId, request),
          () => listTodayDeliveries(accessToken),
          recoverNeedsAttention,
        );
        if (result.unauthorized) {
          await loadQueue();
          signOut();
          return;
        }
      }
      const nextStops = await listTodayDeliveries(accessToken);
      await repository.reconcile(user.id, nextStops, { requeueConflictedStops: false });
      setStops(nextStops);
      setFeedback(null);
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load today’s deliveries.');
    } finally {
      await loadQueue();
      if (!quiet) setLoading(false);
      setRefreshing(false);
    }
  }, [accessToken, loadQueue, signOut, user]);

  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));
  useEffect(() => {
    const interval = setInterval(() => { void refresh(false, true, true); }, 15000);
    return () => clearInterval(interval);
  }, [refresh]);

  const queuedByOrder = useMemo(() => new Map(queue.map((item) => [item.orderId, item])), [queue]);

  async function createAction(stop: DeliveryStopContract, outcome: 'delivered' | 'not_delivered', reason?: RiderNotDeliveredReason) {
    if (!user || !accessToken || busyOrderId) return;
    setBusyOrderId(stop.orderId);
    setError(null);
    setFeedback(null);
    try {
      const idempotencyKey = `${user.id}:${stop.orderId}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
      let request: RiderDeliveryActionRequestContract;
      if (outcome === 'delivered') {
        const evidence = await captureDeliveryEvidence();
        request = { idempotencyKey, outcome: 'delivered', ...evidence };
      } else {
        if (!reason) throw new Error('Select a supported reason for the unsuccessful delivery.');
        request = { idempotencyKey, outcome: 'not_delivered', reason };
      }

      // The action only appears as queued after the immutable payload is durably written.
      const repository = await getRiderActionQueue();
      await repository.enqueue(user.id, stop.orderId, request);
      await loadQueue();
      setFeedback('Action saved on this device. Syncing with the server…');
      const result = await synchronizeRiderActions(repository, user.id, (orderId, savedRequest) => submitDeliveryAction(accessToken, orderId, savedRequest));
      if (result.unauthorized) {
        signOut();
        return;
      }
      if (result.retryPending) setFeedback('Action remains safely queued and will retry with the same request.');
      else if (result.attention) setFeedback('The server rejected the action. Review the queue message before taking further action.');
      else setFeedback('Server acknowledged the action. Refreshing delivery status…');
      await refresh(true, false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not record the delivery action.');
    } finally {
      await loadQueue();
      setBusyOrderId(null);
    }
  }

  function confirmNotDelivered(stop: DeliveryStopContract, reason: RiderNotDeliveredReason) {
    Alert.alert('Record unsuccessful delivery?', `Record “${reason}” for ${stop.customer.name}?`, [
      { text: 'Go back', style: 'cancel' },
      { text: 'Confirm', style: 'destructive', onPress: () => void createAction(stop, 'not_delivered', reason) },
    ]);
  }

  async function openStopInMaps(stop: DeliveryStopContract) {
    const url = getStopMapsUrl(stop.customer.address);
    if (!url) {
      setNavigationError({ orderId: stop.orderId, message: 'No usable delivery address was provided for this stop.' });
      return;
    }
    try {
      await Linking.openURL(url);
      setNavigationError(null);
    } catch {
      setNavigationError({ orderId: stop.orderId, message: 'Could not open a maps application for this address.' });
    }
  }

  return (
    <AppScreen scroll={false}>
      <Text variant="title">Today’s deliveries</Text>
      <Text style={{ color: theme.textSecondary }}>Stops stay in the order returned by the backend.</Text>
      {loading ? <View style={styles.center}><ActivityIndicator /><Text>Loading deliveries…</Text></View> : null}
      {!loading && error ? <View style={[styles.card, { borderColor: theme.border }]}><Text style={{ color: theme.danger }}>{error}</Text><ActionButton title="Try again" onPress={() => void refresh()} /></View> : null}
      {!loading ? <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh(true)} />} contentContainerStyle={styles.list}>
        {queue.length > 0 ? <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Text variant="heading">Saved delivery actions</Text>
          {queue.map((entry) => <View key={entry.orderId} style={styles.queueItem}>
            <View style={styles.grow}>
              <Text>Order {entry.orderId} · {entry.request.outcome === 'delivered' ? 'Delivered' : `Not delivered: ${entry.request.reason}`}</Text>
              <Text variant="caption" style={{ color: entry.state === 'needs_attention' ? theme.danger : theme.textSecondary }}>
                {entry.state === 'acknowledged'
                  ? entry.serverActionStatus === 'pending_review' ? 'Pending Admin review; unconfirmed' : 'Acknowledged, awaiting backend reconciliation'
                  : entry.state === 'queued' ? `Queued${entry.lastError ? `: ${entry.lastError}` : ''}` : `Needs Rider attention: ${entry.lastError ?? 'Server rejected the action.'}`}
              </Text>
            </View>
            {entry.state === 'queued' ? <ActionButton title="Retry sync" onPress={() => void refresh(true)} /> : null}
            {entry.state === 'needs_attention' ? <ActionButton title="Check backend state" onPress={() => void refresh(true, true, false, true)} /> : null}
          </View>)}
        </View> : null}
        {stops.length === 0 && !error ? <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}><Text>No deliveries were assigned for today.</Text></View> : null}
        {stops.map((stop) => {
          const queued = queuedByOrder.get(stop.orderId);
          const isBusy = busyOrderId === stop.orderId;
          const canAct = !queued && (stop.deliveryStatus === 'open' || (stop.deliveryStatus === 'not_delivered' && stop.notDeliveredReason === 'missed delivery window'));
          const mapsUrl = getStopMapsUrl(stop.customer.address);
          return <View key={stop.orderId} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
            <View style={styles.titleRow}>
              <View style={styles.grow}><Text variant="heading">{stop.customer.name}</Text><Text variant="caption" style={{ color: theme.textSecondary }}>Stop {stop.routeStopOrder ?? '—'} · {stop.routeName ?? 'Assigned route'}</Text></View>
              <Text style={{ color: statusColor(stop.deliveryStatus, theme) }}>{statusLabel(stop.deliveryStatus)}</Text>
            </View>
            {stop.customer.address ? <Text>{stop.customer.address}</Text> : null}
            {mapsUrl ? <ActionButton title="Open in Maps" onPress={() => void openStopInMaps(stop)} /> : <Text style={{ color: theme.textSecondary }}>No delivery address provided; navigation is unavailable.</Text>}
            {navigationError?.orderId === stop.orderId ? <Text accessibilityRole="alert" style={{ color: theme.danger }}>{navigationError.message}</Text> : null}
            <Text>Phone: {stop.customer.phone}</Text>
            {stop.customer.deliveryInstructions ? <Text>Instructions: {stop.customer.deliveryInstructions}</Text> : null}
            <View style={styles.items}>
              {stop.items.map((item) => <Text key={`${stop.orderId}-${item.productId}-${item.subscriptionId}`}>
                {item.productName} — {item.subscriptionQuantity} × {item.productQuantity} {item.productUnit}
              </Text>)}
            </View>
            {stop.notDeliveredReason ? <Text style={{ color: theme.textSecondary }}>Reason: {stop.notDeliveredReason}</Text> : null}
            {stop.deliveredAt ? <Text variant="caption" style={{ color: theme.textSecondary }}>Recorded: {new Date(stop.deliveredAt).toLocaleString()}</Text> : null}
            {canAct ? <View style={styles.actions}>
              <ActionButton title={isBusy ? 'Saving…' : 'Delivered'} disabled={isBusy || busyOrderId !== null} onPress={() => void createAction(stop, 'delivered')} />
              {RIDER_NOT_DELIVERED_REASONS.map((reason) => <ActionButton key={reason} title={reason} disabled={isBusy || busyOrderId !== null} style={{ backgroundColor: theme.backgroundSelected }} onPress={() => confirmNotDelivered(stop, reason)} />)}
            </View> : null}
          </View>;
        })}
      </ScrollView> : null}
      {feedback ? <Text style={{ color: theme.textSecondary }}>{feedback}</Text> : null}
    </AppScreen>
  );
}

function statusLabel(status: DeliveryStopContract['deliveryStatus']): string {
  if (status === 'pending_review') return 'Pending review · unconfirmed';
  if (status === 'not_delivered') return 'Not delivered';
  if (status === 'delivered') return 'Delivered';
  return 'Open';
}

function statusColor(status: DeliveryStopContract['deliveryStatus'], theme: ReturnType<typeof useTheme>): string {
  return status === 'delivered' ? theme.primary : status === 'pending_review' ? theme.textSecondary : status === 'not_delivered' ? theme.danger : theme.text;
}

const styles = StyleSheet.create({
  list: { gap: Spacing.three, paddingBottom: Spacing.five },
  center: { alignItems: 'center', paddingVertical: Spacing.five, gap: Spacing.two },
  card: { borderWidth: 1, borderRadius: 14, padding: Spacing.three, gap: Spacing.two },
  titleRow: { flexDirection: 'row', gap: Spacing.two, alignItems: 'center' },
  grow: { flex: 1, gap: Spacing.one },
  items: { paddingLeft: Spacing.two, gap: Spacing.one },
  actions: { gap: Spacing.two },
  queueItem: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
});
