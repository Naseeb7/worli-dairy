import { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import type { ConsumerAddOnContract } from '@worli-dairy/shared';
import { ConsumerSignInPrompt } from '@/components/consumer-sign-in-prompt';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { listConsumerAddOns } from '@/features/consumer/api';
import { useTheme } from '@/hooks/use-theme';

export default function ConsumerAddOnHistoryScreen() {
  const { accessToken, user } = useSession();
  if (!accessToken || !user) return <ConsumerSignInPrompt title="Add-on history" />;
  return <ConsumerAddOnHistorySession key={`${user.id}:${accessToken}`} accessToken={accessToken} />;
}

function ConsumerAddOnHistorySession({ accessToken }: { accessToken: string }) {
  const theme = useTheme();
  const { signOut } = useSession();
  const [items, setItems] = useState<ConsumerAddOnContract[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (pull = false) => {
    if (pull) setRefreshing(true); else setLoading(true);
    setError('');
    try {
      setItems(await listConsumerAddOns(accessToken));
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load add-on history.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [accessToken, signOut]);

  useEffect(() => { void load(); }, [load]);

  return (
    <AppScreen scroll={false}>
      <Text variant="title">Add-on history</Text>
      {loading ? <StatePanel kind="loading" title="Loading add-ons" message="Fetching add-on requests saved by the backend." /> : null}
      {!loading && error ? <StatePanel kind="error" title="Add-on history unavailable" message={error} /> : null}
      {!loading && error ? <ActionButton title="Try again" onPress={() => void load()} /> : null}
      {!loading && !error && items?.length === 0 ? <StatePanel title="No add-ons yet" message="Scheduled one-time add-ons will appear here." /> : null}
      {!loading && !error && items ? (
        <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />} contentContainerStyle={styles.list}>
          {items.map((item) => (
            <View key={item.id} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
              <Text variant="heading">{item.productName || 'Product name unavailable'}</Text>
              <Text>Quantity: {item.quantity}</Text>
              <Text>Delivery date: {item.deliveryDate}</Text>
              <Text>Status: {item.status.replaceAll('_', ' ')}</Text>
              {item.orderId ? <Text>Order: {item.orderId}</Text> : null}
            </View>
          ))}
        </ScrollView>
      ) : null}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.three, paddingBottom: Spacing.five },
  card: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.one },
});
