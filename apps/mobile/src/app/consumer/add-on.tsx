import { useEffect, useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';

import type { ConsumerAddOnContract } from '@worli-dairy/shared';
import { ConsumerSignInPrompt } from '@/components/consumer-sign-in-prompt';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { useSession } from '@/features/auth/session-context';
import { isUnauthorizedError } from '@/features/auth/api';
import { ApiClientError } from '@/services/api-client';
import { createConsumerAddOn, listProducts } from '@/features/consumer/api';
import { formatRupees } from '@/features/consumer/format';
import type { Product } from '@/features/consumer/types';
import { getConsumerAddOnState, saveConsumerAddOnState } from '@/features/consumer/add-on-attempt-store';
import type { AddOnAttempt } from '@/features/consumer/add-on-attempt-repository';
import { getAddOnSubmission } from '@/features/consumer/add-on-workflows.mjs';
import { useTheme } from '@/hooks/use-theme';
import { useNotification } from '@/components/ui/notification-popup';
import { Link } from 'expo-router';

export default function ConsumerAddOnScreen() {
  const { accessToken, user, signOut } = useSession();
  const params = useLocalSearchParams<{ productId?: string }>();
  if (!accessToken || !user) return <ConsumerSignInPrompt title="One-time add-on" />;
  return <ConsumerAddOnSession key={`${user.id}:${accessToken}`} userId={user.id} accessToken={accessToken} signOut={signOut} initialProductId={params.productId} />;
}

function ConsumerAddOnSession({
  userId, accessToken, signOut, initialProductId,
}: { userId: string; accessToken: string; signOut: () => void; initialProductId?: string }) {
  const theme = useTheme();
  const { showNotification } = useNotification();
  const [products, setProducts] = useState<Product[]>([]);
  const [productId, setProductId] = useState(initialProductId ?? '');
  const [quantity, setQuantity] = useState('1');
  const [attempt, setAttempt] = useState<AddOnAttempt>();
  const [result, setResult] = useState<ConsumerAddOnContract>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [stateReady, setStateReady] = useState(false);
  const [loadVersion, setLoadVersion] = useState(0);

  useEffect(() => {
    let active = true;
    void Promise.allSettled([listProducts(), getConsumerAddOnState(userId)]).then(([catalogueResult, stateResult]) => {
      if (!active) return;
      if (catalogueResult.status === 'fulfilled') {
        setProducts(catalogueResult.value.filter((product) => product.isActive));
        setLoadError('');
      } else {
        setLoadError(catalogueResult.reason instanceof Error ? catalogueResult.reason.message : 'Could not load active products.');
      }
      if (stateResult.status === 'fulfilled') {
        setStateReady(true);
        if (stateResult.value.attempt) {
          setAttempt(stateResult.value.attempt);
          setProductId(stateResult.value.attempt.productId);
          setQuantity(String(stateResult.value.attempt.quantity));
        }
        setResult(stateResult.value.lastResult);
      } else {
        setLoadError(stateResult.reason instanceof Error ? `Saved request state could not be loaded: ${stateResult.reason.message}` : 'Saved request state could not be loaded.');
      }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [loadVersion, signOut, userId]);

  async function submit() {
    if (busyRef.current) return;
    if (!stateReady) {
      setError('Saved request state is not available yet. Reload before submitting.');
      return;
    }
    const selectedProductId = attempt?.productId ?? productId;
    const parsedQuantity = attempt?.quantity ?? Number(quantity);
    if (!attempt && !products.some((product) => product._id === selectedProductId)) {
      setError('Select an active product.');
      return;
    }
    if (!Number.isSafeInteger(parsedQuantity) || parsedQuantity < 1) {
      setError('Quantity must be a positive whole number.');
      return;
    }

    const currentAttempt = getAddOnSubmission(attempt, selectedProductId, parsedQuantity, () =>
      `${userId}:${Date.now()}:${Math.random().toString(36).slice(2)}`.slice(0, 128));
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      await saveConsumerAddOnState(userId, { attempt: currentAttempt, lastResult: result });
      setAttempt(currentAttempt);
      const created = await createConsumerAddOn(accessToken, currentAttempt);
      await saveConsumerAddOnState(userId, { lastResult: created });
      setAttempt(undefined);
      setResult(created);
      showNotification({ kind: 'success', title: 'Request status', message: created.replayed ? 'Recovered the previously accepted request. No second add-on was created.' : 'Add-on request accepted by the backend.' });
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      if (cause instanceof ApiClientError && (cause.status === 400 || cause.status === 422)) {
        await saveConsumerAddOnState(userId, { lastResult: result }).catch(() => undefined);
        setAttempt(undefined);
      }
      setError(cause instanceof Error ? cause.message : 'The add-on request could not be confirmed. Retry the same request.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const selectedProduct = products.find((product) => product._id === productId);
  if (loading) return <AppScreen><StatePanel kind="loading" title="Loading add-on form" message="Getting active products and any pending request." /></AppScreen>;
  if ((loadError && !attempt && products.length === 0) || (!stateReady && !loading)) return (
    <AppScreen>
      <Text variant="title">One-time add-on</Text>
      <StatePanel kind="error" title="Add-on form could not load" message={loadError || error || 'Saved request state could not be loaded.'} />
      <ActionButton title="Try again" onPress={() => { setError(''); setLoadError(''); setStateReady(false); setLoading(true); setLoadVersion((version) => version + 1); }} />
    </AppScreen>
  );

  return (
    <AppScreen>
      <Text variant="title">One-time add-on</Text>
      <Text>{attempt ? 'Retry the saved add-on request exactly as originally submitted.' : 'Select an active product and quantity. The backend chooses the eligible delivery date.'}</Text>
      {attempt ? (
        <View style={[styles.result, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Text variant="heading">Existing request retry</Text>
          <Text>Original product ID: {attempt.productId}</Text>
          <Text>Original quantity: {attempt.quantity}</Text>
          <Text>Original idempotency key: {attempt.idempotencyKey}</Text>
          {!products.some((product) => product._id === attempt.productId) ? (
            <Text>The product is no longer in the active catalogue. The original request remains retryable.</Text>
          ) : null}
        </View>
      ) : null}
      {loadError ? <StatePanel kind="error" title={attempt ? 'Catalogue unavailable' : 'Products could not load'} message={loadError} /> : null}
      {!attempt && products.length === 0 ? <StatePanel title="No active products" message="There are no active products available for a new add-on." /> : null}
      {!attempt && products.map((product) => (
        <ActionButton
          key={product._id}
          title={`${product.name} — ${product.quantity} ${product.unit}, ${formatRupees(product.pricePaise)}`}
          disabled={busy}
          onPress={() => setProductId(product._id)}
          style={StyleSheet.flatten([styles.product, { backgroundColor: product._id === productId ? theme.primary : theme.backgroundElement, borderColor: theme.border }])}
        />
      ))}
      <TextInput
        accessibilityLabel="Add-on quantity"
        keyboardType="number-pad"
        editable={!attempt && !busy}
        onChangeText={setQuantity}
        value={attempt ? String(attempt.quantity) : quantity}
        style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]}
      />
      {attempt ? <Text>Request status: awaiting confirmation. Retry will use the original product, quantity and idempotency key.</Text> : null}
      {error ? <StatePanel kind="error" title="Request not confirmed" message={error} /> : null}
      <ActionButton title={busy ? 'Scheduling…' : attempt ? 'Retry same request' : 'Schedule add-on'} disabled={busy || !stateReady || (!attempt && (Boolean(loadError) || products.length === 0 || !selectedProduct))} onPress={() => void submit()} />
      {result ? (
        <View style={[styles.result, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Text variant="heading">Latest add-on</Text>
          <Text>{result.productName} · {result.quantity}</Text>
          <Text>Delivery date: {result.deliveryDate}</Text>
          <Text>Status: {result.status.replaceAll('_', ' ')}</Text>
          {result.replayed ? <Text>This is a replay of an already accepted request.</Text> : null}
          {result.orderId ? <Text>Order reference: {result.orderId}</Text> : null}
          <Link href="/consumer/add-on-history" asChild><ActionButton title="View all add-ons" style={{ backgroundColor: theme.backgroundSelected }} /></Link>
        </View>
      ) : null}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  product: { minHeight: 64, borderWidth: 1 },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 10, paddingHorizontal: Spacing.three },
  result: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.one },
});
