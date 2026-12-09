import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import type { DeliveryStopContract, RiderDeliveryActionRequestContract, RiderDeliveryWindowContract, RiderNotDeliveredReason } from '@worli-dairy/shared';
import { RIDER_NOT_DELIVERED_REASONS } from '@worli-dairy/shared';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { getRiderActionQueue } from '@/features/rider/storage';
import { getTodayDeliveriesSnapshot, listTodayDeliveries, submitDeliveryAction } from '@/features/rider/api';
import { captureDeliveryEvidence } from '@/features/rider/location';
import { getStopMapsUrl } from '@/features/rider/navigation';
import { synchronizeRiderActions } from '@/features/rider/queue-sync';
import type { RiderActionQueueEntry } from '@/features/rider/action-queue';
import { useTheme } from '@/hooks/use-theme';
import { displayLabel } from '@/features/display-labels';

const DELIVERY_WINDOW_FRESHNESS_MS = 30_000;
type WindowGuard = { window: RiderDeliveryWindowContract; receivedAt: number };

function deliveryWindowFreshnessMs(window: RiderDeliveryWindowContract): number {
  const closesAt = Date.parse(window.closesAt);
  const issuedAt = Date.parse(window.issuedAt);
  if (!Number.isFinite(closesAt) || !Number.isFinite(issuedAt)) return 0;
  return Math.min(DELIVERY_WINDOW_FRESHNESS_MS, Math.max(0, closesAt - issuedAt));
}

function isFreshOpenWindow(guard: WindowGuard | null): boolean {
  return guard !== null && guard.window.state === 'open'
    && performance.now() - guard.receivedAt <= deliveryWindowFreshnessMs(guard.window);
}

export default function RiderDeliveries() {
  const theme = useTheme();
  const { accessToken, user, signOut } = useSession();
  const [stops, setStops] = useState<DeliveryStopContract[]>([]);
  const [deliveryWindow, setDeliveryWindow] = useState<RiderDeliveryWindowContract | null>(null);
  const [windowReceivedAt, setWindowReceivedAt] = useState<number | null>(null);
  const [windowExpired, setWindowExpired] = useState(false);
  const [queue, setQueue] = useState<RiderActionQueueEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [navigationError, setNavigationError] = useState<{ orderId: string; message: string } | null>(null);
  const windowGuard = useRef<WindowGuard | null>(null);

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
    windowGuard.current = null;
    setDeliveryWindow(null);
    setWindowReceivedAt(null);
    setWindowExpired(false);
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
      const snapshot = await getTodayDeliveriesSnapshot(accessToken);
      const nextStops = snapshot.stops;
      await repository.reconcile(user.id, nextStops, { requeueConflictedStops: false });
      setStops(nextStops);
      const receivedAt = performance.now();
      windowGuard.current = { window: snapshot.deliveryWindow, receivedAt };
      setDeliveryWindow(snapshot.deliveryWindow);
      setWindowReceivedAt(receivedAt);
      setWindowExpired(false);
      setFeedback(null);
    } catch (cause) {
      windowGuard.current = null;
      setDeliveryWindow(null);
      setWindowReceivedAt(null);
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load today’s deliveries.');
    } finally {
      await loadQueue();
      if (!quiet) setLoading(false);
      setRefreshing(false);
    }
  }, [accessToken, loadQueue, signOut, user]);

  useEffect(() => {
    if (windowReceivedAt === null || deliveryWindow === null) return;
    const remaining = Math.max(0, deliveryWindowFreshnessMs(deliveryWindow) - (performance.now() - windowReceivedAt));
    const timeout = setTimeout(() => {
      windowGuard.current = null;
      setWindowExpired(true);
    }, remaining);
    return () => clearTimeout(timeout);
  }, [deliveryWindow, windowReceivedAt]);

  useEffect(() => { void refresh(); }, [refresh]);

  const queuedByOrder = useMemo(() => new Map(queue.map((item) => [item.orderId, item])), [queue]);

  async function createAction(stop: DeliveryStopContract, outcome: 'delivered' | 'not_delivered', reason?: RiderNotDeliveredReason) {
    if (!user || !accessToken || busyOrderId) return;
    if (!isFreshOpenWindow(windowGuard.current)) {
      setError(windowGuard.current?.window.state === 'not_open'
        ? 'Delivery actions open at 5:00 AM.'
        : windowGuard.current?.window.state === 'closed'
          ? 'The delivery window is closed. Refresh deliveries to see the latest status.'
          : 'The delivery window could not be verified. Refresh deliveries before recording an action.');
      return;
    }
    if (stop.deliveryStatus !== 'open') return;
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

      if (!isFreshOpenWindow(windowGuard.current)) {
        throw new Error('The delivery window could not be verified as open. Refresh deliveries before recording an action.');
      }

      // The action only appears as queued after the immutable payload is durably written.
      const repository = await getRiderActionQueue();
      if (!isFreshOpenWindow(windowGuard.current)) {
        throw new Error('The delivery window could not be verified as open. Refresh deliveries before queuing an action.');
      }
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
      <Text style={{ color: theme.textSecondary }}>Stops are shown in their assigned order.</Text>
      {deliveryWindow?.state === 'not_open' ? <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}><Text>Delivery actions open at 5:00 AM.</Text></View> : null}
      {deliveryWindow?.state === 'closed' ? <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}><Text style={{ color: theme.danger }}>Delivery window closed. Remaining open deliveries are marked not delivered.</Text></View> : null}
      {!loading && (!deliveryWindow || windowExpired) ? <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}><Text style={{ color: theme.textSecondary }}>The delivery window could not be verified. Refresh deliveries before recording an action.</Text></View> : null}
      {loading ? <View style={styles.center}><ActivityIndicator /><Text>Loading deliveries…</Text></View> : null}
      {!loading && error ? <View style={[styles.card, { borderColor: theme.border }]}><Text style={{ color: theme.danger }}>{error}</Text><ActionButton title="Try again" onPress={() => void refresh()} /></View> : null}
      {!loading ? <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh(true)} />} contentContainerStyle={styles.list}>
        {queue.length > 0 ? <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Text variant="heading">Saved delivery actions</Text>
          {queue.map((entry) => <View key={entry.orderId} style={styles.queueItem}>
            <View style={styles.grow}>
              <Text>Order {entry.orderId} · {entry.request.outcome === 'delivered' ? 'Delivered' : `Not delivered: ${displayLabel(entry.request.reason ?? '')}`}</Text>
              <Text variant="caption" style={{ color: entry.state === 'needs_attention' ? theme.danger : theme.textSecondary }}>
                {entry.state === 'acknowledged'
                  ? entry.serverActionStatus === 'pending_review' ? 'Pending Admin review; unconfirmed' : 'Saved; waiting for delivery status confirmation'
                  : entry.state === 'queued' ? `Queued${entry.lastError ? `: ${entry.lastError}` : ''}` : `Needs Rider attention: ${entry.lastError ?? 'Server rejected the action.'}`}
              </Text>
            </View>
            {entry.state === 'queued' ? <ActionButton title="Retry sync" onPress={() => void refresh(true)} /> : null}
            {entry.state === 'needs_attention' ? <ActionButton title="Check delivery status" onPress={() => void refresh(true, true, false, true)} /> : null}
          </View>)}
        </View> : null}
        {stops.length === 0 && !error ? <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}><Text>No deliveries were assigned for today.</Text></View> : null}
        {stops.map((stop) => {
          const queued = queuedByOrder.get(stop.orderId);
          const isBusy = busyOrderId === stop.orderId;
          const canAct = !queued && !loading && !refreshing && !windowExpired
            && isFreshOpenWindow(windowGuard.current) && stop.deliveryStatus === 'open';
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
            {stop.notDeliveredReason ? <Text style={{ color: theme.textSecondary }}>Reason: {displayLabel(stop.notDeliveredReason)}</Text> : null}
            {stop.deliveredAt ? <Text variant="caption" style={{ color: theme.textSecondary }}>Recorded: {new Date(stop.deliveredAt).toLocaleString()}</Text> : null}
            {canAct ? <View style={styles.actions}>
              <ActionButton title={isBusy ? 'Saving…' : 'Delivered'} disabled={isBusy || busyOrderId !== null} onPress={() => void createAction(stop, 'delivered')} />
              {RIDER_NOT_DELIVERED_REASONS.map((reason) => <ActionButton key={reason} title={displayLabel(reason)} disabled={isBusy || busyOrderId !== null} style={{ backgroundColor: theme.backgroundSelected }} onPress={() => confirmNotDelivered(stop, reason)} />)}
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
  return status === 'delivered' ? theme.success : status === 'pending_review' ? theme.warning : status === 'not_delivered' ? theme.danger : theme.info;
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
