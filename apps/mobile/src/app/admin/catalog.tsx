import { useCallback, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, RefreshControl, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';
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
      showNotification({ kind: 'success', title: editing ? 'Product updated' : 'Product added', message: `${saved.name} is ${saved.isActive ? 'active' : 'inactive'} as confirmed by the backend.` });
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
      <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />} contentContainerStyle={styles.content}>
        <Text variant="title">Product catalogue</Text>
        <Text style={{ color: theme.textSecondary }}>Manage products using the Admin product endpoints. Price is entered in rupees and sent as paise.</Text>
        {loading ? <StatePanel kind="loading" title="Loading products" message="Fetching products available in the catalogue." /> : null}
        {!loading && loadError ? <StatePanel kind="error" title="Products could not load" message={loadError} /> : null}
        {!loading && loadError ? <ActionButton title="Try again" onPress={() => void load()} /> : null}
        {!loading && !loadError && products.length === 0 ? <StatePanel title="No products" message="The backend returned no products." /> : null}
        {!loading ? <ActionButton title="Add product" disabled={busy} onPress={() => resetForm(true)} /> : null}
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
      <Modal visible={formVisible} transparent animationType="slide" statusBarTranslucent onRequestClose={() => { if (!busy) resetForm(); }}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.modalBackdrop}>
          <NotificationViewport />
          <View style={[styles.modalCard, { backgroundColor: theme.background, borderColor: theme.border }]}>
            <View style={styles.modalHeader}>
              <Text variant="heading">{selected ? `Edit product: ${selected.name}` : 'Add product'}</Text>
              <ActionButton title="Close" disabled={busy} onPress={() => resetForm()} style={styles.closeButton} />
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.form}>
              <TextInput accessibilityLabel="Product name" value={name} onChangeText={setName} placeholder="Name" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]} />
              <TextInput accessibilityLabel="Product description" value={description} onChangeText={setDescription} placeholder="Description" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]} />
              <TextInput accessibilityLabel="Product price in rupees" keyboardType="decimal-pad" value={price} onChangeText={setPrice} placeholder="Price in rupees" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]} />
              <TextInput accessibilityLabel="Product pack quantity" keyboardType="number-pad" value={quantity} onChangeText={setQuantity} placeholder="Pack quantity" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]} />
              <TextInput accessibilityLabel="Product unit" value={unit} onChangeText={setUnit} placeholder="Unit (for example, L)" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]} />
              {selected ? <View style={styles.statusControl}>
                <View style={styles.statusCopy}>
                  <Text variant="heading">Product status</Text>
                  <Text style={{ color: isActive ? theme.primary : theme.textSecondary }}>{isActive ? 'Active' : 'Inactive'}</Text>
                </View>
                <Switch accessibilityLabel="Product active status" value={isActive} onValueChange={setIsActive} disabled={busy} trackColor={{ false: theme.border, true: theme.primary }} />
              </View> : null}
              {formError ? <StatePanel kind="error" title="Product was not saved" message={formError} /> : null}
              <View style={styles.formActions}>
                <ActionButton title="Cancel" disabled={busy} onPress={() => resetForm()} style={styles.cancelButton} />
                <ActionButton title={busy ? 'Saving…' : selected ? 'Save changes' : 'Create product'} disabled={busy} onPress={() => void submit()} />
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  content: { gap: Spacing.three, paddingBottom: Spacing.five },
  list: { gap: Spacing.two, paddingBottom: Spacing.three },
  product: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
  form: { gap: Spacing.two, paddingBottom: Spacing.three },
  input: { minHeight: 46, borderWidth: 1, borderRadius: 10, paddingHorizontal: Spacing.three },
  modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' },
  modalCard: { maxHeight: '92%', borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1, padding: Spacing.three, gap: Spacing.two },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  closeButton: { minHeight: 40, alignSelf: 'auto' },
  statusControl: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: '#8888', borderRadius: 10, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two },
  statusCopy: { gap: Spacing.one },
  formActions: { flexDirection: 'row', gap: Spacing.two },
  cancelButton: { flex: 1 },
});
