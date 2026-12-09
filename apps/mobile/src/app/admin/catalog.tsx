import { useCallback, useRef, useState } from 'react';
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
import { createAdminProduct, listAdminProducts, updateAdminProduct, type AdminProductInput } from '@/features/admin/api';
import type { Product } from '@/features/consumer/types';
import { formatRupees } from '@/features/consumer/format';
import { useTheme } from '@/hooks/use-theme';

function priceToPaise(value: string): number | null {
  const normalized = value.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const [rupees, paise = ''] = normalized.split('.');
  const amount = Number(rupees) * 100 + Number(paise.padEnd(2, '0'));
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

export default function AdminCatalogScreen() {
  const theme = useTheme();
  const { accessToken, signOut } = useSession();
  const [products, setProducts] = useState<Product[]>([]);
  const [selected, setSelected] = useState<Product | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [lastSaved, setLastSaved] = useState<Product | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async (pull = false) => {
    if (!accessToken) {
      setError('An Admin session is required to load products.');
      setLoading(false);
      return;
    }
    if (pull) setRefreshing(true); else setLoading(true);
    setError('');
    try {
      setProducts(await listAdminProducts(accessToken));
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load products.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [accessToken, signOut]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  function resetForm() {
    setSelected(null);
    setName('');
    setDescription('');
    setPrice('');
    setQuantity('1');
    setUnit('');
    setIsActive(true);
    setError('');
    setNotice('');
    setLastSaved(null);
  }

  function editProduct(product: Product) {
    setSelected(product);
    setName(product.name);
    setDescription(product.description);
    setPrice((product.pricePaise / 100).toFixed(2));
    setQuantity(String(product.quantity));
    setUnit(product.unit);
    setIsActive(product.isActive);
    setError('');
    setNotice('');
    setLastSaved(null);
  }

  async function submit() {
    if (busyRef.current) return;
    const normalizedName = name.trim();
    const normalizedUnit = unit.trim();
    const pricePaise = priceToPaise(price);
    const parsedQuantity = Number(quantity);
    if (!normalizedName) { setError('Product name is required.'); return; }
    if (!normalizedUnit) { setError('Product unit is required.'); return; }
    if (pricePaise === null) { setError('Enter a positive price with up to two decimal places.'); return; }
    if (!Number.isSafeInteger(parsedQuantity) || parsedQuantity < 1) { setError('Pack quantity must be a positive whole number.'); return; }
    if (!accessToken) { setError('An Admin session is required to save products.'); return; }

    const input: AdminProductInput = { name: normalizedName, description: description.trim(), pricePaise, quantity: parsedQuantity, unit: normalizedUnit, isActive };
    busyRef.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    setLastSaved(null);
    try {
      const saved = selected
        ? await updateAdminProduct(accessToken, selected._id, input)
        : await createAdminProduct(accessToken, input);
      setProducts((current) => {
        const remaining = current.filter((product) => product._id !== saved._id);
        return saved.isActive ? [...remaining, saved].sort((left, right) => left.name.localeCompare(right.name)) : remaining;
      });
      resetForm();
      setLastSaved(saved);
      setNotice(`${saved.name} saved by the backend as ${saved.isActive ? 'active' : 'inactive'}.`);
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof ApiClientError && cause.response?.error.code === 'PRODUCT_EXISTS'
        ? 'A product with this name already exists.'
        : cause instanceof Error ? cause.message : 'Could not save product changes.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <AppScreen scroll={false}>
      <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />} contentContainerStyle={styles.content}>
        <Text variant="title">Product catalogue</Text>
        <Text style={{ color: theme.textSecondary }}>Manage products using the Admin product endpoints. Price is entered in rupees and sent as paise.</Text>
        {loading ? <StatePanel kind="loading" title="Loading products" message="Fetching products available in the catalogue." /> : null}
        {!loading && error && products.length === 0 ? <StatePanel kind="error" title="Products could not load" message={error} /> : null}
        {!loading && error && products.length === 0 ? <ActionButton title="Try again" onPress={() => void load()} /> : null}
        {!loading && !error && products.length === 0 ? <StatePanel title="No active products" message="The backend returned no products from its active-products catalogue." /> : null}
        {!loading && products.length > 0 ? (
          <View style={styles.list}>
          {products.map((product) => (
            <View key={product._id} style={[styles.product, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
              <Text variant="heading">{product.name}</Text>
              <Text>{product.quantity} {product.unit} · {formatRupees(product.pricePaise)}</Text>
              {product.description ? <Text>{product.description}</Text> : null}
              <Text>Status: {product.isActive ? 'Active' : 'Inactive'}</Text>
              <ActionButton title="Edit product" onPress={() => editProduct(product)} />
            </View>
          ))}
          </View>
        ) : null}
        <View style={styles.form}>
        <Text variant="heading">{selected ? `Edit ${selected.name}` : 'Add product'}</Text>
        {selected ? <ActionButton title="Add a different product" onPress={resetForm} /> : null}
        <TextInput accessibilityLabel="Product name" value={name} onChangeText={setName} placeholder="Name" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]} />
        <TextInput accessibilityLabel="Product description" value={description} onChangeText={setDescription} placeholder="Description" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]} />
        <TextInput accessibilityLabel="Product price in rupees" keyboardType="decimal-pad" value={price} onChangeText={setPrice} placeholder="Price in rupees" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]} />
        <TextInput accessibilityLabel="Product pack quantity" keyboardType="number-pad" value={quantity} onChangeText={setQuantity} placeholder="Pack quantity" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]} />
        <TextInput accessibilityLabel="Product unit" value={unit} onChangeText={setUnit} placeholder="Unit (for example, L)" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]} />
        <ActionButton title={`Set product ${isActive ? 'active' : 'inactive'}`} onPress={() => setIsActive((active) => !active)} disabled={busy} />
        {error ? <StatePanel kind="error" title="Product was not saved" message={error} /> : null}
        {notice ? <StatePanel kind="success" title="Product updated" message={notice} /> : null}
        {lastSaved ? <Text>Backend confirmed: {lastSaved.name} is {lastSaved.isActive ? 'active' : 'inactive'}.</Text> : null}
        <ActionButton title={busy ? 'Saving…' : selected ? 'Save product changes' : 'Create product'} disabled={busy} onPress={() => void submit()} />
        <Text style={{ color: theme.textSecondary }}>The backend product list includes active products only. After deactivation, this list cannot retrieve that product for reactivation.</Text>
        </View>
      </ScrollView>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  content: { gap: Spacing.three, paddingBottom: Spacing.five },
  list: { gap: Spacing.two, paddingBottom: Spacing.three },
  product: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
  form: { gap: Spacing.two, paddingBottom: Spacing.five },
  input: { minHeight: 46, borderWidth: 1, borderRadius: 10, paddingHorizontal: Spacing.three },
});
