import { Link, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, RefreshControl, StyleSheet, TextInput, View } from 'react-native';

import { ConsumerSignInPrompt } from '@/components/consumer-sign-in-prompt';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { ConfirmationSheet } from '@/components/ui/confirmation-sheet';
import { DateField } from '@/components/ui/date-field';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import {
  cancelSubscription,
  getSubscription,
  listProducts,
  pauseSubscription,
  previewSubscriptionCancellation,
  resumeSubscription,
  skipDelivery,
  updateSubscription,
  type UpdateSubscriptionInput,
} from '@/features/consumer/api';
import { FREQUENCY_LABELS, isValidDate, WEEKDAY_LABELS } from '@/features/consumer/format';
import type { Product, Subscription, SubscriptionFrequency } from '@/features/consumer/types';
import { useTheme } from '@/hooks/use-theme';
import { useNotification } from '@/components/ui/notification-popup';

type ConfirmedAction =
  | { kind: 'update'; input: UpdateSubscriptionInput; summary: string }
  | { kind: 'pause'; startDate: string; endDate: string }
  | { kind: 'resume'; date?: string }
  | { kind: 'skip'; date: string }
  | { kind: 'cancel'; effectiveDate: string };

const frequencies: { value: SubscriptionFrequency; label: string }[] = [
  { value: 'daily', label: 'Daily' },
  { value: 'alternate_days', label: 'Alternate days' },
  { value: 'weekdays', label: 'Selected weekdays' },
];

export default function SubscriptionDetailScreen() {
  const theme = useTheme();
  const { showNotification } = useNotification();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { accessToken, signOut } = useSession();
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [quantity, setQuantity] = useState('');
  const [frequency, setFrequency] = useState<SubscriptionFrequency>('daily');
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [pauseStart, setPauseStart] = useState('');
  const [pauseEnd, setPauseEnd] = useState('');
  const [resumeDate, setResumeDate] = useState('');
  const [skipDate, setSkipDate] = useState('');
  const [confirmation, setConfirmation] = useState<ConfirmedAction | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const hasLoadedRef = useRef(false);

  const load = useCallback(async (refresh = false) => {
    if (!accessToken || !id) return;
    if (refresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const [detail, productList] = await Promise.all([
        getSubscription(accessToken, id),
        listProducts(),
      ]);
      setSubscription(detail);
      setProducts(productList);
      setQuantity(String(detail.quantity));
      setFrequency(detail.frequency);
      setWeekdays(detail.weekdays ?? []);
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load subscription details.');
    } finally {
      hasLoadedRef.current = true;
      if (refresh) setRefreshing(false);
      else setLoading(false);
    }
  }, [accessToken, id, signOut]);

  useFocusEffect(useCallback(() => {
    void load(hasLoadedRef.current);
  }, [load]));

  const productById = useMemo(() => new Map(products.map((product) => [product._id, product])), [products]);

  async function requestCancel() {
    if (!accessToken || !id || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      const preview = await previewSubscriptionCancellation(accessToken, id);
      setConfirmation({ kind: 'cancel', effectiveDate: preview.effectiveDate });
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'The cancellation date could not be loaded.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function confirmAction() {
    if (!accessToken || !id || !confirmation || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      let updated: Subscription;
      let successMessage: string;
      switch (confirmation.kind) {
        case 'update':
          updated = await updateSubscription(accessToken, id, confirmation.input);
          successMessage = 'Changes saved. The backend returned the effective date below.';
          break;
        case 'pause':
          updated = await pauseSubscription(accessToken, id, {
            startDate: confirmation.startDate,
            endDate: confirmation.endDate,
          });
          successMessage = `Pause saved for ${confirmation.startDate} through ${confirmation.endDate}.`;
          break;
        case 'resume':
          updated = await resumeSubscription(accessToken, id, confirmation.date);
          successMessage = confirmation.date ? `Resume saved for ${confirmation.date}.` : 'Resume saved using the backend’s current eligible date.';
          break;
        case 'skip':
          updated = await skipDelivery(accessToken, id, confirmation.date);
          successMessage = `Delivery skip saved for ${confirmation.date}.`;
          break;
        case 'cancel':
          updated = await cancelSubscription(accessToken, id);
          successMessage = `Cancellation request saved. Effective ${updated.pendingChanges.find(({ changes }) => changes.status === 'cancelled')?.effectiveDate ?? 'date returned by backend'}.`;
          break;
      }
      setSubscription(updated);
      showNotification({ kind: 'success', title: 'Subscription updated', message: successMessage });
      setConfirmation(null);
      try {
        setSubscription(await getSubscription(accessToken, id));
      } catch (refreshCause) {
        if (isUnauthorizedError(refreshCause)) signOut();
        setError(`Change saved, but details could not refresh: ${refreshCause instanceof Error ? refreshCause.message : 'Unknown error.'}`);
      }
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'The subscription change could not be saved.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function requestUpdate() {
    if (!subscription) return;
    const parsedQuantity = Number(quantity);
    if (!Number.isInteger(parsedQuantity) || parsedQuantity < 1) {
      setError('Quantity must be a whole number greater than zero.');
      return;
    }
    if (frequency === 'weekdays' && weekdays.length === 0) {
      setError('Choose at least one weekday.');
      return;
    }

    const input: UpdateSubscriptionInput = {};
    if (parsedQuantity !== subscription.quantity) input.quantity = parsedQuantity;
    if (frequency !== subscription.frequency) input.frequency = frequency;
    if (frequency === 'weekdays' && (
      frequency !== subscription.frequency ||
      weekdays.join(',') !== (subscription.weekdays ?? []).join(',')
    )) input.weekdays = weekdays;

    if (Object.keys(input).length === 0) {
      setError('There are no subscription changes to save.');
      return;
    }
    const changed = [
      input.quantity ? `quantity: ${input.quantity}` : '',
      input.frequency ? `frequency: ${FREQUENCY_LABELS[input.frequency]}` : '',
      input.weekdays ? `weekdays: ${weekdayNames(input.weekdays)}` : '',
    ].filter(Boolean).join(', ');
    setError('');
    setConfirmation({ kind: 'update', input, summary: changed });
  }

  function requestPause() {
    if (!isValidDate(pauseStart) || !isValidDate(pauseEnd)) {
      setError('Enter valid pause dates as YYYY-MM-DD.');
      return;
    }
    if (pauseStart > pauseEnd) {
      setError('Pause end date must be on or after the start date.');
      return;
    }
    setError('');
    setConfirmation({ kind: 'pause', startDate: pauseStart, endDate: pauseEnd });
  }

  function requestResume() {
    if (resumeDate && !isValidDate(resumeDate)) {
      setError('Enter a valid resume date as YYYY-MM-DD, or leave it blank.');
      return;
    }
    if (resumeDate && !subscription?.pauseRanges.some(({ startDate, endDate }) => startDate <= resumeDate && resumeDate <= endDate)) {
      setError('Choose a resume date within a scheduled pause range.');
      return;
    }
    setError('');
    setConfirmation({ kind: 'resume', ...(resumeDate ? { date: resumeDate } : {}) });
  }

  function requestSkip() {
    if (!isValidDate(skipDate)) {
      setError('Enter a valid delivery date as YYYY-MM-DD.');
      return;
    }
    setError('');
    setConfirmation({ kind: 'skip', date: skipDate });
  }

  function toggleWeekday(day: number) {
    setWeekdays((current) => current.includes(day)
      ? current.filter((value) => value !== day)
      : [...current, day].sort((left, right) => left - right));
  }

  if (!accessToken) return <ConsumerSignInPrompt title="Subscription details" />;
  if (loading) return <AppScreen><StatePanel kind="loading" title="Loading subscription" message="Getting subscription details." /></AppScreen>;
  if (error && !subscription) return <AppScreen><Text variant="title">Subscription details</Text><StatePanel kind="error" title="Details could not load" message={error} /><ActionButton onPress={() => void load()} title="Try again" /></AppScreen>;
  if (!subscription) return <AppScreen><StatePanel title="Subscription unavailable" message="No subscription details were returned." /></AppScreen>;

  const currentProduct = productById.get(subscription.productId);
  const isActive = subscription.status === 'active';
  const hasPendingCancellation = subscription.pendingChanges.some(({ changes }) => changes.status === 'cancelled');
  const pendingGroups = groupPendingChanges(subscription.pendingChanges, productById);

  return (
    <AppScreen refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />}>
      <View style={styles.header}>
        <Link href="/consumer/subscriptions" asChild><ActionButton title="Back to subscriptions" /></Link>
        <Text variant="title">Subscription details</Text>
        <Text style={{ color: theme.textSecondary }}>{currentProduct?.name ?? 'Product'}</Text>
      </View>

      <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <Text variant="heading">Current plan</Text>
        <Text>Product: {currentProduct?.name ?? 'Unavailable product'}</Text>
        <Text>Pack: {currentProduct ? `${currentProduct.quantity} ${currentProduct.unit}` : '—'}</Text>
        <Text>Quantity: {subscription.quantity}</Text>
        <Text>Frequency: {FREQUENCY_LABELS[subscription.frequency]}</Text>
        {subscription.weekdays?.length ? <Text>Weekdays: {weekdayNames(subscription.weekdays)}</Text> : null}
        <Text>Start date: {subscription.startDate}</Text>
        <Text>Status: {subscription.status.replace('_', ' ')}</Text>
      </View>

      {subscription.pendingChanges.length > 0 ? (
        <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Text variant="heading">Pending changes</Text>
          <View style={styles.pendingContent}>
            {pendingGroups.map((group) => (
              <Text key={group.effectiveDate}>
                <Text variant="heading" style={group.cancelled ? { color: theme.danger } : undefined}>{group.summary}</Text>
                {'\n'}<Text style={{ color: theme.textSecondary }}>Effective {group.effectiveDate}</Text>
              </Text>
            ))}
          </View>
        </View>
      ) : null}

      {hasPendingCancellation ? <StatePanel title="Cancellation scheduled" message="No further schedule changes are available while cancellation is pending." /> : null}

      {subscription.pauseRanges.length > 0 ? (
        <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Text variant="heading">Pause ranges</Text>
          {subscription.pauseRanges.map((range) => <Text key={`${range.startDate}-${range.endDate}`}>{range.startDate} through {range.endDate}</Text>)}
        </View>
      ) : null}

      {subscription.skippedDates.length > 0 ? (
        <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Text variant="heading">Skipped dates</Text>
          {subscription.skippedDates.map((date) => <Text key={date}>{date}</Text>)}
        </View>
      ) : null}

      {isActive && !hasPendingCancellation ? (
        <>
          <Text variant="heading">Change subscription</Text>
          <Text style={{ color: theme.textSecondary }}>The backend applies its current cutoff and effective-date rules when you save.</Text>
          <TextInput
            accessibilityLabel="Subscription quantity"
            keyboardType="number-pad"
            onChangeText={setQuantity}
            style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]}
            value={quantity}
          />
          <View style={styles.options}>
            {frequencies.map((item) => (
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ selected: frequency === item.value }}
                key={item.value}
                onPress={() => setFrequency(item.value)}
                style={[styles.option, { borderColor: frequency === item.value ? theme.primary : theme.border, backgroundColor: theme.backgroundElement }]}
              >
                <Text>{item.label}</Text>
              </Pressable>
            ))}
          </View>
          {frequency === 'weekdays' ? (
            <View style={styles.weekdays}>
              {WEEKDAY_LABELS.map(({ day, label }) => (
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: weekdays.includes(day) }}
                  key={day}
                  onPress={() => toggleWeekday(day)}
                  style={[styles.dayButton, { backgroundColor: weekdays.includes(day) ? theme.primary : theme.backgroundElement, borderColor: theme.border }]}
                >
                  <Text style={{ color: weekdays.includes(day) ? '#FFFFFF' : theme.text }}>{label}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          <ActionButton title="Review changes" disabled={busy} onPress={requestUpdate} />

          <Text variant="heading">Pause</Text>
          <DateField label="Pause start date" value={pauseStart} onChange={setPauseStart} />
          <DateField label="Pause end date" value={pauseEnd} onChange={setPauseEnd} minimumDate={pauseStart || undefined} />
          <ActionButton title="Review pause" disabled={busy} onPress={requestPause} />

          {subscription.pauseRanges.length > 0 ? (
            <>
              <Text variant="heading">Resume</Text>
              <Text style={{ color: theme.textSecondary }}>Use a date within a pause range, or leave blank to use the backend’s current eligible date.</Text>
              <DateField label="Resume date (optional)" value={resumeDate} onChange={setResumeDate} minimumDate={todayDate()} optional />
              <ActionButton title="Review resume" disabled={busy} onPress={requestResume} />
            </>
          ) : null}

          <Text variant="heading">Skip a delivery</Text>
          <DateField label="Skip delivery date" value={skipDate} onChange={setSkipDate} />
          <ActionButton title="Review skip" disabled={busy} onPress={requestSkip} />

          {!hasPendingCancellation ? <ActionButton title="Cancel subscription" disabled={busy} onPress={() => void requestCancel()} /> : null}
        </>
      ) : null}

      {error && !confirmation ? <StatePanel kind="error" title="Change not saved" message={error} /> : null}
      <ConfirmationSheet
        visible={confirmation !== null}
        title={confirmation?.kind === 'cancel' ? 'Confirm cancellation' : 'Confirm this change'}
        summary={confirmationSummary(confirmation)}
        confirmLabel={confirmation?.kind === 'cancel' ? 'Confirm cancellation' : 'Confirm'}
        saving={busy}
        error={confirmation ? error || undefined : undefined}
        onConfirm={() => void confirmAction()}
        onCancel={() => setConfirmation(null)}
      />
      <ActionButton title={refreshing ? 'Refreshing…' : 'Refresh details'} disabled={busy || refreshing} onPress={() => void load(true)} />
    </AppScreen>
  );
}

function weekdayNames(days: number[]): string {
  return days.map((day) => WEEKDAY_LABELS.find((item) => item.day === day)?.label ?? String(day)).join(', ');
}

function todayDate(): string {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
}

function describeChanges(
  changes: Subscription['pendingChanges'][number]['changes'],
  productById: ReadonlyMap<string, Product>,
): string {
  const values = [
    changes.status === 'cancelled' ? 'Cancellation' : '',
    changes.productId ? `Product: ${productById.get(changes.productId)?.name ?? 'updated'}` : '',
    changes.quantity !== undefined ? `Quantity: ${changes.quantity}` : '',
    changes.frequency ? `Frequency: ${FREQUENCY_LABELS[changes.frequency]}` : '',
    changes.weekdays?.length ? `Weekdays: ${weekdayNames(changes.weekdays)}` : '',
  ].filter(Boolean);
  return values.join(' · ') || 'Subscription change';
}

function groupPendingChanges(pending: Subscription['pendingChanges'], productById: ReadonlyMap<string, Product>) {
  const groups = new Map<string, { summaries: string[]; cancelled: boolean }>();
  for (const item of pending) {
    const group = groups.get(item.effectiveDate) ?? { summaries: [], cancelled: false };
    const summary = describeChanges(item.changes, productById);
    if (!group.summaries.includes(summary)) group.summaries.push(summary);
    group.cancelled ||= item.changes.status === 'cancelled';
    groups.set(item.effectiveDate, group);
  }
  return [...groups.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([effectiveDate, group]) => ({
    effectiveDate,
    summary: group.summaries.join(' · '),
    cancelled: group.cancelled,
  }));
}

function confirmationSummary(action: ConfirmedAction | null): string {
  if (!action) return '';
  switch (action.kind) {
    case 'update': return `Save ${action.summary}? The backend will determine its effective date.`;
    case 'pause': return `Pause deliveries from ${action.startDate} through ${action.endDate}?`;
    case 'resume': return action.date ? `Resume the paused subscription on ${action.date}?` : 'Resume using the backend’s current eligible date?';
    case 'skip': return `Skip the delivery scheduled for ${action.date}?`;
    case 'cancel': return `Your subscription will be cancelled effective ${action.effectiveDate}.`;
  }
}

const styles = StyleSheet.create({
  header: { gap: Spacing.two, paddingTop: Spacing.two },
  card: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
  pendingContent: { gap: Spacing.two },
  options: { gap: Spacing.two },
  option: { minHeight: 46, justifyContent: 'center', paddingHorizontal: Spacing.three, borderWidth: 1, borderRadius: 12 },
  input: { minHeight: 50, borderWidth: 1, borderRadius: 12, paddingHorizontal: Spacing.three },
  weekdays: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  dayButton: { minWidth: 48, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: 12 },
});
