import { Link } from 'expo-router';
import type { Href } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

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

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setProducts(await listProducts());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load products.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  if (loading) return <AppScreen><StatePanel kind="loading" title="Loading catalogue" message="Getting available products." /></AppScreen>;
  if (error) return <AppScreen><Text variant="title">Catalogue</Text><StatePanel kind="error" title="Catalogue could not load" message={error} /><ActionButton onPress={() => void load()} title="Try again" /></AppScreen>;
  if (products.length === 0) return <AppScreen><Text variant="title">Catalogue</Text><StatePanel title="No products available" message="There are no active products right now." /></AppScreen>;

  return (
    <AppScreen>
      <View style={styles.header}>
        <Text variant="title">Catalogue</Text>
        <Text style={{ color: theme.textSecondary }}>Available dairy products</Text>
      </View>
      {products.map((product) => (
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
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.two, paddingTop: Spacing.two },
  card: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.three },
  productInfo: { gap: Spacing.one },
  secondaryButton: { minHeight: 44 },
});
