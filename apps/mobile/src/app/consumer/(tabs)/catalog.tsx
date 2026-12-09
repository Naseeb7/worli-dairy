import { Link, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { listProducts } from '@/features/consumer/api';
import { formatRupees } from '@/features/consumer/format';
import type { Product } from '@/features/consumer/types';
import { useTheme } from '@/hooks/use-theme';

export default function ConsumerCatalogueScreen() {
  const theme = useTheme();
  const [products, setProducts] = useState<Product[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (pull = false) => {
    if (pull) setRefreshing(true); else setLoading(true);
    setError('');
    try {
      setProducts(await listProducts());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load products.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  return (
    <AppScreen scroll={false}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />}
      >
        <View style={styles.header}>
          <Text variant="title">Catalogue</Text>
          <Text style={{ color: theme.textSecondary }}>Available dairy products</Text>
        </View>
        {loading ? <StatePanel kind="loading" title="Loading catalogue" message="Getting available products." /> : null}
        {!loading && error ? <StatePanel kind="error" title="Catalogue could not load" message={error} /> : null}
        {!loading && error && products.length === 0 ? <ActionButton onPress={() => void load()} title="Try again" /> : null}
        {!loading && !error && products.length === 0 ? <StatePanel title="No products available" message="There are no active products right now." /> : null}
        {!loading && products.map((product) => (
          <View key={product._id} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
            <View style={styles.productInfo}>
              <Text variant="heading">{product.name}</Text>
              <Text style={{ color: theme.textSecondary }}>{product.quantity} {product.unit}</Text>
              {product.description ? <Text style={{ color: theme.textSecondary }}>{product.description}</Text> : null}
              <Text style={{ color: theme.primary, fontWeight: '700' }}>{formatRupees(product.pricePaise)}</Text>
            </View>
            <Link href={{ pathname: '/consumer/create-subscription', params: { productId: product._id } }} asChild>
              <ActionButton title="Subscribe" />
            </Link>
            <Link href={{ pathname: '/consumer/add-on', params: { productId: product._id } } as unknown as Href} asChild>
              <ActionButton title="Order once" style={StyleSheet.flatten(styles.secondaryButton)} />
            </Link>
          </View>
        ))}
      </ScrollView>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, gap: Spacing.three, paddingBottom: Spacing.five },
  header: { gap: Spacing.two, paddingTop: Spacing.two },
  card: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.three },
  productInfo: { gap: Spacing.one },
  secondaryButton: { minHeight: 44 },
});
