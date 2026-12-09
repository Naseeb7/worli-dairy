import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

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

export default function ConsumerDeliveryCalendarScreen() {
  const { accessToken, user } = useSession();
  if (!accessToken || !user) return <ConsumerSignInPrompt title="Delivery calendar" />;
  return <ConsumerDeliveryCalendarSession key={`${user.id}:${accessToken}`} accessToken={accessToken} />;
}

function ConsumerDeliveryCalendarSession({ accessToken }: { accessToken: string }) {
  const theme = useTheme();
  const { signOut } = useSession();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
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
      <Text variant="title">Delivery calendar</Text>
      <Text>Choose an explicit date range to view delivery outcomes returned by the backend.</Text>
      <TextInput accessibilityLabel="Calendar start date" placeholder="From YYYY-MM-DD" placeholderTextColor={theme.textSecondary} value={from} onChangeText={setFrom} style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]} />
      <TextInput accessibilityLabel="Calendar end date" placeholder="To YYYY-MM-DD" placeholderTextColor={theme.textSecondary} value={to} onChangeText={setTo} style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]} />
      <ActionButton title={loading ? 'Loading…' : entries === null ? 'Load calendar' : 'Refresh calendar'} disabled={loading} onPress={() => void load()} />
      {error ? <StatePanel kind="error" title="Calendar could not load" message={error} /> : null}
      {loading ? <StatePanel kind="loading" title="Loading deliveries" message="Fetching entries for the selected dates." /> : null}
      {entries && entries.length === 0 ? <StatePanel title="No delivery entries" message="No delivered, skipped or not-delivered entries were returned for this range." /> : null}
      {entries?.map((entry, index) => (
        <View key={`${entry.deliveryDate}:${entry.orderId ?? index}`} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Text variant="heading">{entry.deliveryDate}</Text>
          <Text style={{ color: theme.primary, fontWeight: '700' }}>{entry.status.replaceAll('_', ' ')}</Text>
          {entry.reason ? <Text>Reason: {entry.reason.replaceAll('_', ' ')}</Text> : null}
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
  input: { minHeight: 48, borderWidth: 1, borderRadius: 10, paddingHorizontal: Spacing.three },
  card: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.one },
});
