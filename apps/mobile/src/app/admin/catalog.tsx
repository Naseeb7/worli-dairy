import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, RefreshControl, ScrollView, StyleSheet, Switch, TextInput, View, type ScrollViewInstance } from 'react-native';
import { useFocusEffect, usePreventRemove } from 'expo-router';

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
import { NotificationViewport, useNotification } from '@/components/ui/notification-popup';

function priceToPaise(value: string): number | null {
  const normalized = value.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const [rupees, paise = ''] = normalized.split('.');
  const amount = Number(rupees) * 100 + Number(paise.padEnd(2, '0'));
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

export default function AdminCatalogScreen() {
  const theme = useTheme();
  const pageScroll = useRef<ScrollViewInstance>(null);
  const { showNotification } = useNotification();
  const { accessToken, signOut } = useSession();
  const [products, setProducts] = useState<Product[]>([]);
  const [selected, setSelected] = useState<Product | null>(null);
  const [formVisible, setFormVisible] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [loadError, setLoadError] = useState('');
  const [formError, setFormError] = useState('');

  const load = useCallback(async (pull = false) => {
    if (!accessToken) {
      setLoadError('An Admin session is required to load products.');
      setLoading(false);
      return;
    }
    if (pull) setRefreshing(true); else setLoading(true);
    setLoadError('');
    try {
      setProducts(await listAdminProducts(accessToken));
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setLoadError(cause instanceof Error ? cause.message : 'Could not load products.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [accessToken, signOut]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  usePreventRemove(formVisible && !busy, ({ repeat }) => {
      Alert.alert('Leave this form?', 'Your unsaved product changes will be discarded.', [
        { text: 'Keep editing', style: 'cancel' },
        { text: 'Leave and discard', style: 'destructive', onPress: () => { resetForm(); repeat(); } },
      ]);
  });

  useEffect(() => {
    if (!formVisible) return;
    const frame = requestAnimationFrame(() => pageScroll.current?.scrollToEnd({ animated: true }));
    return () => cancelAnimationFrame(frame);
  }, [formVisible]);

  function resetForm(open = false) {
    setFormVisible(open);
    setSelected(null);
    setName('');
    setDescription('');
    setPrice('');
    setQuantity('1');
    setUnit('');
    setIsActive(true);
    setFormError('');
  }

  function editProduct(product: Product) {
    setSelected(product);
    setName(product.name);
    setDescription(product.description);
    setPrice((product.pricePaise / 100).toFixed(2));
    setQuantity(String(product.quantity));
    setUnit(product.unit);
    setIsActive(product.isActive);
    setFormError('');
    setFormVisible(true);
  }

  async function submit() {
    if (busyRef.current) return;
    const normalizedName = name.trim();
    const normalizedUnit = unit.trim();
    const pricePaise = priceToPaise(price);
    const parsedQuantity = Number(quantity);
    if (!normalizedName) { setFormError('Product name is required.'); return; }
    if (!normalizedUnit) { setFormError('Product unit is required.'); return; }
    if (pricePaise === null) { setFormError('Enter a positive price with up to two decimal places.'); return; }
    if (!Number.isSafeInteger(parsedQuantity) || parsedQuantity < 1) { setFormError('Pack quantity must be a positive whole number.'); return; }
    if (!accessToken) { setFormError('An Admin session is required to save products.'); return; }

    const editing = selected !== null;
    const input: AdminProductInput = { name: normalizedName, description: description.trim(), pricePaise, quantity: parsedQuantity, unit: normalizedUnit, isActive: editing ? isActive : true };
    busyRef.current = true;
    setBusy(true);
    setFormError('');
    try {
      const saved = selected
        ? await updateAdminProduct(accessToken, selected._id, input)
        : await createAdminProduct(accessToken, input);
      setProducts((current) => {
        const remaining = current.filter((product) => product._id !== saved._id);
        return [...remaining, saved].sort((left, right) => left.name.localeCompare(right.name));
      });
      resetForm();
      showNotification({ kind: 'success', title: editing ? 'Product updated' : 'Product added', message: `${saved.name} is now ${saved.isActive ? 'active' : 'inactive'}.` });
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setFormError(cause instanceof ApiClientError && cause.response?.error.code === 'PRODUCT_EXISTS'
        ? 'A product with this name already exists.'
        : cause instanceof Error ? cause.message : 'Could not save product changes.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <AppScreen scroll={false}>
      <ScrollView ref={pageScroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />} contentContainerStyle={styles.content}>
        <Text style={{ color: theme.textSecondary }}>Manage products using the Admin product endpoints. Price is entered in rupees and sent as paise.</Text>
        {loading ? <StatePanel kind="loading" title="Loading products" message="Fetching products available in the catalogue." /> : null}
        {!loading && loadError ? <StatePanel kind="error" title="Products could not load" message={loadError} /> : null}
        {!loading && loadError ? <ActionButton title="Try again" onPress={() => void load()} /> : null}
        {!loading && !loadError && products.length === 0 ? <StatePanel title="No products" message="No products were found." /> : null}
        {!loading ? <ActionButton title="Add product" disabled={busy} onPress={() => resetForm(true)} /> : null}
        {formVisible ? <View style={[styles.formCard, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <View style={styles.modalHeader}>
            <Text variant="heading">{selected ? `Edit product: ${selected.name}` : 'Add product'}</Text>
            <ActionButton title="Close" disabled={busy} onPress={() => resetForm()} style={styles.closeButton} />
          </View>
          <View style={styles.form}>
            <Text>Product name</Text>
            <TextInput accessibilityLabel="Product name" value={name} onChangeText={setName} placeholder="Product name" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, backgroundColor: theme.background, borderColor: theme.border }]} />
            <Text>Description</Text>
            <TextInput accessibilityLabel="Product description" value={description} onChangeText={setDescription} placeholder="Description" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, backgroundColor: theme.background, borderColor: theme.border }]} />
            <Text>Price in rupees</Text>
            <TextInput accessibilityLabel="Product price in rupees" keyboardType="decimal-pad" value={price} onChangeText={setPrice} placeholder="Price in rupees" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, backgroundColor: theme.background, borderColor: theme.border }]} />
            <Text>Pack quantity</Text>
            <TextInput accessibilityLabel="Product pack quantity" keyboardType="number-pad" value={quantity} onChangeText={setQuantity} placeholder="Pack quantity" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, backgroundColor: theme.background, borderColor: theme.border }]} />
            <Text>Unit</Text>
            <TextInput accessibilityLabel="Product unit" value={unit} onChangeText={setUnit} placeholder="Unit (for example, L)" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, backgroundColor: theme.background, borderColor: theme.border }]} />
            {selected ? <View style={[styles.statusControl, { borderColor: theme.border }]}>
              <View style={styles.statusCopy}>
                <Text variant="heading">Product status</Text>
                <Text style={{ color: isActive ? theme.success : theme.textSecondary }}>{isActive ? 'Active' : 'Inactive'}</Text>
              </View>
              <Switch accessibilityLabel="Product active status" value={isActive} onValueChange={setIsActive} disabled={busy} trackColor={{ false: theme.border, true: theme.primary }} />
            </View> : null}
            {formError ? <Text accessibilityRole="alert" style={{ color: theme.danger }}>{formError}</Text> : null}
            <View style={styles.formActions}>
              <ActionButton title="Cancel" disabled={busy} onPress={() => resetForm()} style={styles.cancelButton} />
              <ActionButton title={busy ? 'Saving…' : selected ? 'Save changes' : 'Create product'} disabled={busy} onPress={() => void submit()} />
            </View>
          </View>
        </View> : null}
        {!loading && products.length > 0 ? (
          <View style={styles.list}>
          {products.map((product) => (
            <View key={product._id} style={[styles.product, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
              <Text variant="heading">{product.name}</Text>
              <Text>{product.quantity} {product.unit} · {formatRupees(product.pricePaise)}</Text>
              {product.description ? <Text>{product.description}</Text> : null}
              <Text>Status: {product.isActive ? 'Active' : 'Inactive'}</Text>
              <ActionButton title="Edit product" disabled={busy} onPress={() => editProduct(product)} />
            </View>
          ))}
          </View>
        ) : null}
      </ScrollView>
      <NotificationViewport />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  content: { gap: Spacing.three, paddingBottom: Spacing.five },
  list: { gap: Spacing.two, paddingBottom: Spacing.three },
  product: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
  form: { gap: Spacing.two, paddingBottom: Spacing.three },
  input: { minHeight: 46, borderWidth: 1, borderRadius: 10, paddingHorizontal: Spacing.three },
  formCard: { borderWidth: 1, borderRadius: 14, padding: Spacing.three, gap: Spacing.two },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  closeButton: { minHeight: 40, alignSelf: 'auto' },
  statusControl: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderRadius: 10, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two },
  statusCopy: { gap: Spacing.one },
  formActions: { flexDirection: 'row', gap: Spacing.two },
  cancelButton: { flex: 1 },
});
