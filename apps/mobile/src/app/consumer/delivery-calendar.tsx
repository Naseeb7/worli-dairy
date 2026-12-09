import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ConsumerSignInPrompt } from '@/components/consumer-sign-in-prompt';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { useSession } from '@/features/auth/session-context';
import { isUnauthorizedError } from '@/features/auth/api';
import { listConsumerDeliveryCalendar } from '@/features/consumer/api';
import { formatRupees, isValidDate } from '@/features/consumer/format';
import type { ConsumerCalendarEntry } from '@worli-dairy/shared';
import { useTheme } from '@/hooks/use-theme';
import { DateField } from '@/components/ui/date-field';
import { businessMonthRange } from '@/features/business-date';
import { displayLabel } from '@/features/display-labels';

export default function ConsumerDeliveryCalendarScreen() {
  const { accessToken, user } = useSession();
  if (!accessToken || !user) return <ConsumerSignInPrompt title="Delivery calendar" />;
  return <ConsumerDeliveryCalendarSession key={`${user.id}:${accessToken}`} accessToken={accessToken} />;
}

function ConsumerDeliveryCalendarSession({ accessToken }: { accessToken: string }) {
  const theme = useTheme();
  const { signOut } = useSession();
  const [monthRange] = useState(() => businessMonthRange(new Date(), 'Asia/Kolkata'));
  const [from, setFrom] = useState(monthRange.from);
  const [to, setTo] = useState(monthRange.to);
  const [entries, setEntries] = useState<ConsumerCalendarEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function load() {
    if (!isValidDate(from) || !isValidDate(to) || from > to) {
      setError('Enter valid dates in YYYY-MM-DD format, with the start date on or before the end date.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      setEntries(await listConsumerDeliveryCalendar(accessToken, from, to));
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load delivery history.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <AppScreen>
      <Text>Choose a date range to view upcoming deliveries and delivery outcomes.</Text>
      <DateField label="From" value={from} onChange={setFrom} allowPast />
      <DateField label="To" value={to} onChange={setTo} allowPast minimumDate={from || undefined} />
      <ActionButton title={loading ? 'Loading…' : entries === null ? 'Load calendar' : 'Refresh calendar'} disabled={loading} onPress={() => void load()} />
      {error ? <StatePanel kind="error" title="Calendar could not load" message={error} /> : null}
      {loading ? <StatePanel kind="loading" title="Loading deliveries" message="Fetching entries for the selected dates." /> : null}
      {entries && entries.length === 0 ? <StatePanel title="No delivery entries" message="No scheduled or completed deliveries were returned for this range." /> : null}
      {entries?.map((entry, index) => (
        <View key={`${entry.deliveryDate}:${entry.orderId ?? index}`} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Text variant="heading">{entry.deliveryDate}</Text>
          <Text style={{ color: calendarStatusColor(entry.status, theme), fontWeight: '700' }}>{displayLabel(entry.status)}</Text>
          {entry.reason ? <Text>Reason: {displayLabel(entry.reason)}</Text> : null}
          {entry.deliveredAt ? <Text>Delivered at: {entry.deliveredAt}</Text> : null}
          {entry.items?.map((item, itemIndex) => <Text key={`${item.productId}:${itemIndex}`}>{item.productName} · {item.quantity} {item.unit}</Text>)}
          {entry.totalAmountPaise !== undefined ? <Text>Total: {formatRupees(entry.totalAmountPaise)}</Text> : null}
          {entry.orderId ? <Text>Order: {entry.orderId}</Text> : null}
        </View>
      ))}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  card: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.one },
});

function calendarStatusColor(status: ConsumerCalendarEntry['status'], theme: ReturnType<typeof useTheme>): string {
  if (status === 'delivered') return theme.success;
  if (status === 'not_delivered' || status === 'cancelled') return theme.danger;
  if (status === 'pending_review') return theme.warning;
  return theme.info;
}
