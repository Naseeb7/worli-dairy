import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { useSession } from '@/features/auth/session-context';
import { isUnauthorizedError } from '@/features/auth/api';
import { createSubscription, listProducts, type CreateSubscriptionInput } from '@/features/consumer/api';
import type { Product, SubscriptionFrequency } from '@/features/consumer/types';
import { isValidDate, WEEKDAY_LABELS } from '@/features/consumer/format';
import { useTheme } from '@/hooks/use-theme';
import { ConsumerSignInPrompt } from '@/components/consumer-sign-in-prompt';

const frequencies: { value: SubscriptionFrequency; label: string }[] = [
  { value: 'daily', label: 'Daily' },
  { value: 'alternate_days', label: 'Alternate days' },
  { value: 'weekdays', label: 'Selected weekdays' },
];

export default function CreateSubscriptionScreen() {
  const theme = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ productId?: string }>();
  const { accessToken, signOut } = useSession();
  const [products, setProducts] = useState<Product[]>([]);
  const [productId, setProductId] = useState(params.productId ?? '');
  const [quantity, setQuantity] = useState('1');
  const [frequency, setFrequency] = useState<SubscriptionFrequency>('daily');
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [startDate, setStartDate] = useState('');
  const [error, setError] = useState('');
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [reviewing, setReviewing] = useState(false);

  const loadProducts = useCallback(async () => {
    if (!accessToken) return;
    setLoadingProducts(true);
    setError('');
    try {
      const items = await listProducts();
      setProducts(items);
      setProductId((current) => items.some((item) => item._id === current) ? current : items[0]?._id || '');
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load products.');
    } finally {
      setLoadingProducts(false);
    }
  }, [accessToken, signOut]);

  useFocusEffect(useCallback(() => {
    void loadProducts();
  }, [loadProducts]));

  const selectedProduct = useMemo(() => products.find((product) => product._id === productId), [productId, products]);

  function toggleWeekday(day: number) {
    setWeekdays((current) => current.includes(day) ? current.filter((value) => value !== day) : [...current, day].sort((a, b) => a - b));
  }

  function requestCreateReview() {
    const parsedQuantity = Number(quantity);
    if (!Number.isInteger(parsedQuantity) || parsedQuantity < 1) {
      setError('Quantity must be a whole number greater than zero.');
      return;
    }
    if (!productId) {
      setError('Choose a product.');
      return;
    }
    if (frequency === 'weekdays' && weekdays.length === 0) {
      setError('Choose at least one weekday.');
      return;
    }
    if (startDate && !isValidDate(startDate)) {
      setError('Enter a valid start date as YYYY-MM-DD.');
      return;
    }
    setError('');
    setReviewing(true);
  }

  async function confirmCreate() {
    if (!accessToken || savingRef.current) return;
    const parsedQuantity = Number(quantity);

    const input: CreateSubscriptionInput = {
      productId,
      quantity: parsedQuantity,
      frequency,
      ...(frequency === 'weekdays' ? { weekdays } : {}),
      ...(startDate ? { startDate } : {}),
    };

    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      const subscription = await createSubscription(accessToken, input);
      router.replace({ pathname: '/consumer/subscription/[id]', params: { id: subscription._id } });
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not create the subscription.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  if (!accessToken) return <ConsumerSignInPrompt title="Create subscription" />;
  if (loadingProducts) return <AppScreen><StatePanel kind="loading" title="Loading products" message="Getting the available catalogue." /></AppScreen>;
  if (products.length === 0 && error) return <AppScreen><Text variant="title">Create subscription</Text><StatePanel kind="error" title="Products could not load" message={error} /><ActionButton disabled={saving} onPress={() => void loadProducts()} title="Try again" /></AppScreen>;
  if (products.length === 0 && !error) return <AppScreen><Text variant="title">Create subscription</Text><StatePanel title="No products available" message="A subscription cannot be created until an active product is available." /></AppScreen>;

  return (
    <AppScreen>
      <View style={styles.header}>
        <Text variant="title">Create subscription</Text>
        <Text style={{ color: theme.textSecondary }}>Choose a product and delivery schedule.</Text>
      </View>

      <Text variant="heading">Product</Text>
      <View style={styles.options}>
        {products.map((product) => (
          <Pressable
            accessibilityRole="radio"
            accessibilityState={{ selected: product._id === productId }}
            disabled={reviewing}
            key={product._id}
            onPress={() => setProductId(product._id)}
            style={[styles.option, { backgroundColor: theme.backgroundElement, borderColor: product._id === productId ? theme.primary : theme.border }]}
          >
            <Text style={{ fontWeight: '700' }}>{product.name}</Text>
            <Text style={{ color: theme.textSecondary }}>{product.quantity} {product.unit}</Text>
          </Pressable>
        ))}
      </View>
      {selectedProduct ? <Text style={{ color: theme.primary, fontWeight: '700' }}>Product selected: {selectedProduct.name}</Text> : null}

      <Text variant="heading">Quantity</Text>
      <TextInput
        accessibilityLabel="Subscription quantity"
        editable={!reviewing}
        keyboardType="number-pad"
        onChangeText={setQuantity}
        style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]}
        value={quantity}
      />

      <Text variant="heading">Frequency</Text>
      <View style={styles.options}>
        {frequencies.map((item) => (
          <Pressable
            accessibilityRole="radio"
            accessibilityState={{ selected: frequency === item.value }}
            disabled={reviewing}
            key={item.value}
            onPress={() => setFrequency(item.value)}
            style={[styles.option, { backgroundColor: theme.backgroundElement, borderColor: frequency === item.value ? theme.primary : theme.border }]}
          >
            <Text>{item.label}</Text>
          </Pressable>
        ))}
      </View>

      {frequency === 'weekdays' ? (
        <>
          <Text variant="heading">Delivery weekdays</Text>
          <View style={styles.weekdays}>
            {WEEKDAY_LABELS.map(({ day, label }) => (
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: weekdays.includes(day) }}
                disabled={reviewing}
                key={day}
                onPress={() => toggleWeekday(day)}
                style={[styles.dayButton, { backgroundColor: weekdays.includes(day) ? theme.primary : theme.backgroundElement, borderColor: theme.border }]}
              >
                <Text style={{ color: weekdays.includes(day) ? '#FFFFFF' : theme.text }}>{label}</Text>
              </Pressable>
            ))}
          </View>
        </>
      ) : null}

      <Text variant="heading">Start date (optional)</Text>
      <TextInput
        accessibilityLabel="Start date"
        editable={!reviewing}
        onChangeText={setStartDate}
        placeholder="YYYY-MM-DD"
        placeholderTextColor={theme.textSecondary}
        style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]}
        value={startDate}
      />
      <Text style={{ color: theme.textSecondary }}>Leave blank to use the backend’s next eligible start date.</Text>

      {error ? <StatePanel kind="error" title="Subscription not saved" message={error} /> : null}
      {reviewing ? (
        <View style={[styles.review, { backgroundColor: theme.backgroundElement, borderColor: theme.primary }]}>
          <Text variant="heading">Review subscription</Text>
          <Text>{selectedProduct?.name ?? 'Product'} · Quantity {quantity}</Text>
          <Text>Frequency: {frequencies.find((item) => item.value === frequency)?.label}</Text>
          {frequency === 'weekdays' ? <Text>Weekdays: {WEEKDAY_LABELS.filter(({ day }) => weekdays.includes(day)).map(({ label }) => label).join(', ')}</Text> : null}
          <Text>Start date: {startDate || 'Selected by the backend'}</Text>
          <ActionButton disabled={saving || products.length === 0} onPress={() => void confirmCreate()} title={saving ? 'Creating…' : 'Confirm subscription'} />
          <ActionButton disabled={saving} onPress={() => setReviewing(false)} title="Edit details" />
        </View>
      ) : <ActionButton disabled={saving || products.length === 0} onPress={requestCreateReview} title="Review subscription" />}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.two, paddingTop: Spacing.two },
  options: { gap: Spacing.two },
  option: { minHeight: 48, justifyContent: 'center', gap: Spacing.one, paddingHorizontal: Spacing.three, borderWidth: 1, borderRadius: 12 },
  input: { minHeight: 52, borderWidth: 1, borderRadius: 12, paddingHorizontal: Spacing.three },
  weekdays: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  dayButton: { minWidth: 48, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: 12 },
  review: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
});
