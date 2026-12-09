import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect } from 'expo-router';

import type { AdminTomorrowDemandContract } from '@worli-dairy/shared';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { getTomorrowDemand } from '@/features/admin/api';
import { useTheme } from '@/hooks/use-theme';

const GENERATION_STATUS: Record<AdminTomorrowDemandContract['generationStatus'], string> = {
  not_started: 'Not started',
  running: 'Generation running',
  completed: 'Completed',
  failed_requires_admin_attention: 'Failed — admin attention required',
};

export default function AdminDemandScreen() {
  const theme = useTheme();
  const { accessToken, signOut } = useSession();
  const [demand, setDemand] = useState<AdminTomorrowDemandContract | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (pull = false) => {
    if (!accessToken) {
      setError('An Admin session is required to load tomorrow demand.');
      setLoading(false);
      return;
    }
    if (pull) setRefreshing(true); else setLoading(true);
    setError('');
    try {
      setDemand(await getTomorrowDemand(accessToken));
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load tomorrow demand.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [accessToken, signOut]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  return (
    <AppScreen scroll={false}>
      <Text variant="title">Tomorrow demand</Text>
      {loading ? <StatePanel kind="loading" title="Loading demand" message="Fetching the backend demand sheet." /> : null}
      {!loading && error ? <StatePanel kind="error" title="Demand could not load" message={error} /> : null}
      {!loading && error ? <ActionButton title="Try again" onPress={() => void load()} /> : null}
      {!loading && !error && demand ? (
        <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />} contentContainerStyle={styles.content}>
          <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
            <Text variant="heading">Delivery date: {demand.deliveryDate}</Text>
            <Text>Generation: {GENERATION_STATUS[demand.generationStatus]}</Text>
            <Text>Cutoff state: {demand.locked ? 'Locked' : 'Open'}</Text>
            <Text>Demand sheet: {demand.ready ? 'Ready' : 'Not ready'}</Text>
            {demand.generatedAt ? <Text>Generated at: {new Date(demand.generatedAt).toLocaleString()}</Text> : null}
          </View>
          {!demand.ready ? (
            <StatePanel title="Demand quantities unavailable" message="The backend has not marked this demand sheet ready. Product totals and skipped counts are not shown until the backend reports them ready." />
          ) : (
            <>
              <Text variant="heading">Product demand</Text>
              {demand.products.length === 0 ? <StatePanel title="No product demand returned" message="The completed backend demand sheet contains no product rows." /> : demand.products.map((product) => (
                <View key={`${product.productId}:${product.productQuantity}:${product.productUnit}`} style={[styles.row, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
                  <Text variant="heading">{product.productName}</Text>
                  <Text>{product.quantity} packs · {product.productQuantity} {product.productUnit} per pack</Text>
                </View>
              ))}
              <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
                <Text variant="heading">Skipped by generation</Text>
                <Text>Subscriptions: {demand.skipped.subscriptions}</Text>
                <Text>Add-ons: {demand.skipped.addOns}</Text>
              </View>
            </>
          )}
        </ScrollView>
      ) : null}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  content: { gap: Spacing.three, paddingBottom: Spacing.five },
  card: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
  row: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.one },
});
