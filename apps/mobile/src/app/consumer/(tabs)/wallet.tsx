import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, RefreshControl, StyleSheet, TextInput, View } from 'react-native';

import { ConsumerSignInPrompt } from '@/components/consumer-sign-in-prompt';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError, type CurrentUser } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { formatRupees } from '@/features/consumer/format';
import {
  createWalletRecharge,
  listConsumerEligibleOffers,
  getWallet,
  listWalletRecharges,
  listWalletTransactions,
  refreshWalletRechargePaymentStatus,
  verifyWalletRecharge,
  type RechargeVerificationInput,
} from '@/features/consumer/api';
import {
  createRechargeSessionGuard,
  describeRechargeStatus,
  isDefinitiveRechargeValidationError,
  isRechargeSettled,
  getRechargeCreateAttempt,
  parseRechargeAmountToPaise,
} from '@/features/consumer/recharge-workflows.mjs';
import { RazorpayCheckout, type RazorpayCheckoutResult } from '@/features/consumer/razorpay-checkout';
import { clearRechargeAttempt, getRechargeAttempt, saveRechargeAttempt } from '@/features/consumer/recharge-attempt-store';
import type { Recharge, RechargeCreation, Wallet, WalletTransaction } from '@/features/consumer/types';
import type { ConsumerOfferContract, RechargeProviderState } from '@worli-dairy/shared';
import { useTheme } from '@/hooks/use-theme';
import { useNotification } from '@/components/ui/notification-popup';

type CreateAttempt = { amountPaise: number; idempotencyKey: string; rechargeId?: string };
type CheckoutAttempt = { recharge: RechargeCreation; result?: RazorpayCheckoutResult };
type WalletPaymentState = RechargeProviderState | 'not_checked';

export default function ConsumerWalletScreen() {
  const { accessToken, user, signOut } = useSession();
  if (!accessToken || !user) return <ConsumerSignInPrompt title="Wallet" />;
  return (
    <ConsumerWalletSession
      key={`${user.id}:${accessToken}`}
      accessToken={accessToken}
      user={user}
      signOut={signOut}
    />
  );
}

function ConsumerWalletSession({
  accessToken,
  user,
  signOut,
}: {
  accessToken: string;
  user: CurrentUser;
  signOut: () => void;
}) {
  const theme = useTheme();
  const { showNotification } = useNotification();
  const sessionKey = `${user.id}:${accessToken}`;
  const sessionGuardRef = useRef<ReturnType<typeof createRechargeSessionGuard> | null>(null);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [recharges, setRecharges] = useState<Recharge[]>([]);
  const [amount, setAmount] = useState('');
  const [createAttempt, setCreateAttempt] = useState<CreateAttempt | null>(null);
  const [checkoutAttempt, setCheckoutAttempt] = useState<CheckoutAttempt | null>(null);
  const [checkoutVisible, setCheckoutVisible] = useState(false);
  const checkoutVisibleRef = useRef(false);
  const [pendingRechargeId, setPendingRechargeId] = useState('');
  const [reconciliationRequired, setReconciliationRequired] = useState(false);
  const [paymentState, setPaymentState] = useState<WalletPaymentState | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [rechargeOffers, setRechargeOffers] = useState<ConsumerOfferContract[] | null>(null);
  const [offersAmountPaise, setOffersAmountPaise] = useState<number | null>(null);
  const [offersLoading, setOffersLoading] = useState(false);
  const [offersError, setOffersError] = useState('');
  const offersRequestRef = useRef(0);

  const setCheckoutOpen = useCallback((open: boolean) => {
    checkoutVisibleRef.current = open;
    setCheckoutVisible(open);
  }, []);

  const clearRechargeForm = useCallback(() => {
    setAmount('');
    offersRequestRef.current += 1;
    setRechargeOffers(null);
    setOffersAmountPaise(null);
    setOffersLoading(false);
    setOffersError('');
  }, []);

  useEffect(() => {
    const sessionGuard = createRechargeSessionGuard(sessionKey);
    sessionGuardRef.current = sessionGuard;
    return () => {
      sessionGuard.dispose();
      if (sessionGuardRef.current === sessionGuard) sessionGuardRef.current = null;
    };
  }, [sessionKey]);

  const isCurrentSession = useCallback(
    () => sessionGuardRef.current?.isActive(sessionKey) === true,
    [sessionKey],
  );

  const load = useCallback(async (pull = false) => {
    if (!isCurrentSession()) return;
    if (pull) setRefreshing(true);
    else if (!checkoutVisibleRef.current) setLoading(true);
    setError('');
    try {
      const [balance, history, rechargeHistory] = await Promise.all([
        getWallet(accessToken), listWalletTransactions(accessToken), listWalletRecharges(accessToken),
      ]);
      if (!isCurrentSession()) return;
      const savedAttempt = await getRechargeAttempt(user.id);
      if (!isCurrentSession()) return;
      setWallet(balance);
      setTransactions(history);
      setRecharges(rechargeHistory);
      if (savedAttempt?.kind === 'create') {
          const matchingRecharge = rechargeHistory.find(({ id }) => savedAttempt.kind === 'create' && id === savedAttempt.rechargeId);
          if (matchingRecharge && (matchingRecharge.status === 'settled' || matchingRecharge.status === 'abandoned')) {
            await clearRechargeAttempt(user.id);
            if (!isCurrentSession()) return;
            setCreateAttempt(null);
            if (matchingRecharge.status === 'settled') clearRechargeForm();
          } else setCreateAttempt(savedAttempt);
      } else if (savedAttempt?.kind === 'checkout') {
          const current = rechargeHistory.find(({ id }) => id === savedAttempt.recharge.id);
          if (current && (current.status === 'settled' || current.status === 'abandoned')) {
            await clearRechargeAttempt(user.id);
            if (!isCurrentSession()) return;
            setCheckoutAttempt(null);
            if (current.status === 'settled') clearRechargeForm();
          } else {
            setCheckoutAttempt({ recharge: savedAttempt.recharge, result: savedAttempt.result });
            setPaymentState((current) => current ?? (savedAttempt.result ? 'status_unavailable' : 'not_checked'));
          }
      } else if (savedAttempt?.kind === 'pending') {
          const current = rechargeHistory.find(({ id }) => id === savedAttempt.rechargeId);
          if (current?.status === 'settled' || current?.status === 'abandoned') {
            await clearRechargeAttempt(user.id);
            if (!isCurrentSession()) return;
            setPendingRechargeId('');
            setReconciliationRequired(false);
            if (current.status === 'settled') clearRechargeForm();
          } else {
            setPendingRechargeId(savedAttempt.rechargeId);
            setReconciliationRequired(savedAttempt.reconciliationRequired);
            setPaymentState((current) => current ?? (savedAttempt.reconciliationRequired ? 'reconciliation_required' : 'not_checked'));
          }
      }
    } catch (cause) {
      if (!isCurrentSession()) return;
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load wallet information.');
    } finally {
      if (isCurrentSession()) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [accessToken, clearRechargeForm, isCurrentSession, signOut, user]);

  useEffect(() => { void load(); }, [load]);

  const refreshProviderStatus = useCallback(async (rechargeId: string, resumeWhenSafe = false) => {
    if (!isCurrentSession() || !user) return;
    const result = await refreshWalletRechargePaymentStatus(accessToken, rechargeId);
    if (!isCurrentSession()) return;
    setPaymentState(result.paymentState);
    setRecharges((current) => [result.recharge, ...current.filter(({ id }) => id !== result.recharge.id)]);

    if (result.paymentState === 'settled' || result.recharge.status === 'settled') {
      setCheckoutAttempt(null);
      setPendingRechargeId('');
      setReconciliationRequired(false);
      setCreateAttempt(null);
      await clearRechargeAttempt(user.id);
      if (!isCurrentSession()) return;
      clearRechargeForm();
      showNotification({ kind: 'success', title: 'Recharge status', message: 'Razorpay confirms the payment is captured and the wallet recharge is settled.' });
      await load();
      return;
    }

    const existingCheckout = checkoutAttempt?.recharge.id === rechargeId ? checkoutAttempt : null;
    const canRetry = result.paymentState === 'not_attempted' || result.paymentState === 'failed';
    if (canRetry) {
      const recharge = existingCheckout?.recharge ?? {
        ...result.recharge,
        ...(result.razorpayKeyId ? { razorpayKeyId: result.razorpayKeyId } : {}),
      };
      if (recharge.razorpayOrderId && recharge.razorpayKeyId) {
        setCheckoutAttempt({ recharge });
        setPendingRechargeId('');
        setReconciliationRequired(false);
        await saveRechargeAttempt(user.id, { kind: 'checkout', recharge });
        if (resumeWhenSafe && isCurrentSession()) setCheckoutOpen(true);
      } else {
        setPaymentState('status_unavailable');
        setPendingRechargeId(rechargeId);
        await saveRechargeAttempt(user.id, { kind: 'pending', rechargeId, reconciliationRequired: false });
      }
      return;
    }

    const reconciliation = result.paymentState === 'reconciliation_required';
    setPendingRechargeId(rechargeId);
    setReconciliationRequired(reconciliation);
    if (existingCheckout) {
      setCheckoutAttempt({ recharge: existingCheckout.recharge });
      await saveRechargeAttempt(user.id, { kind: 'checkout', recharge: existingCheckout.recharge });
    } else {
      setCheckoutAttempt(null);
      await saveRechargeAttempt(user.id, { kind: 'pending', rechargeId, reconciliationRequired: reconciliation });
    }
  }, [accessToken, checkoutAttempt, clearRechargeForm, isCurrentSession, load, setCheckoutOpen, showNotification, user]);

  const startRecharge = useCallback(async (attempt: CreateAttempt) => {
    if (!isCurrentSession() || busy) return;
    setBusy(true);
    setError('');
    setCreateAttempt(attempt);
    try {
      if (!user) return;
      await saveRechargeAttempt(user.id, { kind: 'create', ...attempt });
      if (!isCurrentSession()) return;
      const recharge = await createWalletRecharge(accessToken, {
        amountPaise: attempt.amountPaise,
        idempotencyKey: attempt.idempotencyKey,
      });
      if (!isCurrentSession()) return;
      if (recharge.status === 'awaiting_payment' && recharge.razorpayOrderId && recharge.razorpayKeyId) {
        const checkout = { recharge };
        await saveRechargeAttempt(user.id, { kind: 'checkout', recharge });
        setCreateAttempt(null);
        setCheckoutAttempt(checkout);
        setPaymentState('not_checked');
        await refreshProviderStatus(recharge.id, true);
      } else if (recharge.status === 'settled' || recharge.status === 'abandoned') {
        await clearRechargeAttempt(user.id);
        setCreateAttempt(null);
        setPendingRechargeId('');
        if (recharge.status === 'settled') clearRechargeForm();
        showNotification({ kind: recharge.status === 'settled' ? 'success' : 'warning', title: 'Recharge status', message: recharge.status === 'settled' ? 'Recharge is settled.' : 'This recharge was abandoned and no credit was applied.' });
      } else {
        const retry = { ...attempt, rechargeId: recharge.id };
        setCreateAttempt(retry);
        await saveRechargeAttempt(user.id, { kind: 'create', ...retry });
        setPendingRechargeId(recharge.id);
        showNotification({ kind: 'info', title: 'Recharge status', message: 'Recharge is pending backend processing or order reconciliation. Retrying will use the original idempotency key.' });
      }
      await load();
    } catch (cause) {
      if (!isCurrentSession()) return;
      if (isUnauthorizedError(cause)) signOut();
      if (checkoutAttempt) setPaymentState('status_unavailable');
      const status = typeof cause === 'object' && cause !== null && 'status' in cause ? cause.status : undefined;
      if (typeof status === 'number' && isDefinitiveRechargeValidationError(status)) {
        setCreateAttempt(null);
        if (user) await clearRechargeAttempt(user.id);
      }
      setError(cause instanceof Error ? cause.message : 'Recharge request could not be completed. Retry will use the same idempotency key.');
    } finally {
      if (isCurrentSession()) setBusy(false);
    }
  }, [accessToken, busy, checkoutAttempt, clearRechargeForm, isCurrentSession, load, refreshProviderStatus, setCheckoutOpen, showNotification, signOut, user]);

  const requestRecharge = useCallback(() => {
    if (busy || !user) return;
    if (createAttempt) {
      void startRecharge(createAttempt);
      return;
    }
    if (checkoutAttempt || pendingRechargeId || recharges.some(({ status }) => status !== 'settled' && status !== 'abandoned')) {
      setError('Resolve or refresh the existing pending recharge before creating another, to avoid duplicate payment attempts.');
      return;
    }
    const amountPaise = parseRechargeAmountToPaise(amount);
    if (amountPaise === null) {
      setError('Enter a positive amount with no more than two decimal places. The backend enforces its configured minimum and maximum.');
      return;
    }
    void startRecharge(getRechargeCreateAttempt(null, user.id, amountPaise));
  }, [amount, busy, checkoutAttempt, createAttempt, pendingRechargeId, recharges, startRecharge, user]);

  const previewRechargeOffers = useCallback(async () => {
    const amountPaise = parseRechargeAmountToPaise(amount);
    if (amountPaise === null || !isCurrentSession()) return;
    const requestId = ++offersRequestRef.current;
    setOffersLoading(true);
    setOffersError('');
    setRechargeOffers(null);
    setOffersAmountPaise(amountPaise);
    try {
      const eligible = await listConsumerEligibleOffers(accessToken, 'recharge', amountPaise);
      if (offersRequestRef.current !== requestId || !isCurrentSession()) return;
      setRechargeOffers(eligible);
    } catch (cause) {
      if (offersRequestRef.current !== requestId || !isCurrentSession()) return;
      if (isUnauthorizedError(cause)) signOut();
      setOffersError(cause instanceof Error ? cause.message : 'Recharge offers could not load.');
      setOffersAmountPaise(null);
    } finally {
      if (offersRequestRef.current === requestId && isCurrentSession()) setOffersLoading(false);
    }
  }, [accessToken, amount, isCurrentSession, signOut]);

  const handleCheckoutResult = useCallback(async (result: RazorpayCheckoutResult) => {
    if (!isCurrentSession() || !checkoutAttempt || !user || busy) return;
    setBusy(true);
    setCheckoutAttempt({ ...checkoutAttempt, result });
    setCheckoutOpen(false);
    setError('');
    showNotification({ kind: 'info', title: 'Recharge status', message: 'Checking payment with the backend. Checkout success is not payment confirmation.' });
    try {
      await saveRechargeAttempt(user.id, { kind: 'checkout', recharge: checkoutAttempt.recharge, result });
      if (!isCurrentSession()) return;
      const verification: RechargeVerificationInput = result;
      await verifyWalletRecharge(accessToken, checkoutAttempt.recharge.id, verification);
      if (!isCurrentSession()) return;
      await refreshProviderStatus(checkoutAttempt.recharge.id);
    } catch (cause) {
      if (!isCurrentSession()) return;
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? `${cause.message} You can retry verification with the same checkout result.` : 'Payment verification failed. Retry verification; do not start another recharge.');
      setCheckoutAttempt({ ...checkoutAttempt, result });
      setPaymentState('status_unavailable');
    } finally {
      if (isCurrentSession()) setBusy(false);
    }
  }, [accessToken, busy, checkoutAttempt, isCurrentSession, refreshProviderStatus, setCheckoutOpen, signOut, user]);

  const retryVerification = useCallback(() => {
    if (checkoutAttempt?.result) void handleCheckoutResult(checkoutAttempt.result);
  }, [checkoutAttempt, handleCheckoutResult]);

  const refreshRecharge = useCallback(async (rechargeId: string, resumeWhenSafe = false) => {
    if (!isCurrentSession() || busy) return;
    setBusy(true);
    setError('');
    try {
      await refreshProviderStatus(rechargeId, resumeWhenSafe);
    } catch (cause) {
      if (!isCurrentSession()) return;
      if (isUnauthorizedError(cause)) signOut();
      setPaymentState('status_unavailable');
      setError(cause instanceof Error
        ? `Payment status could not be determined. The pending recharge is preserved; check status again before resuming. ${cause.message}`
        : 'Payment status could not be determined. The pending recharge is preserved; check status again before resuming.');
    } finally {
      if (isCurrentSession()) setBusy(false);
    }
  }, [busy, isCurrentSession, refreshProviderStatus, signOut]);

  const refreshControl = <RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />;

  if (loading) return <AppScreen refreshControl={refreshControl}><StatePanel kind="loading" title="Loading wallet" message="Getting your balance, transactions and recharges." /></AppScreen>;
  if (error && !wallet) return <AppScreen refreshControl={refreshControl}><Text variant="title">Wallet</Text><StatePanel kind="error" title="Wallet could not load" message={error} /><ActionButton onPress={() => void load()} title="Try again" /></AppScreen>;
  if (!wallet) return <AppScreen><StatePanel title="Wallet unavailable" message="No wallet information was returned." /></AppScreen>;

  if (checkoutAttempt && !checkoutAttempt.result && checkoutVisible) {
    return (
      <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={() => { setCheckoutOpen(false); setPaymentState('not_checked'); }}>
        <AppScreen scroll={false}>
          <View style={styles.checkoutHeader}>
            <Text variant="heading">Secure payment</Text>
            <ActionButton title="Close checkout" onPress={() => { setCheckoutOpen(false); setPaymentState('not_checked'); }} />
          </View>
          <View style={styles.checkout}>
            <RazorpayCheckout
              amountPaise={checkoutAttempt.recharge.amountPaise}
              keyId={checkoutAttempt.recharge.razorpayKeyId ?? ''}
              orderId={checkoutAttempt.recharge.razorpayOrderId ?? ''}
              onResult={(result) => { if (isCurrentSession()) void handleCheckoutResult(result); }}
              onDismiss={() => {
                if (!isCurrentSession()) return;
                setCheckoutOpen(false);
                setPaymentState('not_checked');
                showNotification({ kind: 'warning', title: 'Recharge status', message: 'Checkout was closed. Payment status must be checked before resuming; the recharge remains pending.' });
              }}
              onFailure={(description) => {
                if (!isCurrentSession()) return;
                setCheckoutOpen(false);
                setPaymentState('not_checked');
                setError(description ? `Checkout reported: ${description}. This callback does not confirm provider status. Check status before retrying.` : 'Checkout reported a payment failure. Check provider status before retrying.');
              }}
            />
          </View>
        </AppScreen>
      </Modal>
    );
  }

  return (
    <AppScreen refreshControl={refreshControl}>
      <View style={styles.header}>
        <Text variant="title">Wallet</Text>
        <Text style={{ color: theme.textSecondary }}>Current balance</Text>
        <Text variant="title" style={{ color: theme.primary }}>{formatRupees(wallet.balancePaise)}</Text>
        <ActionButton title="Refresh wallet" onPress={() => void load()} disabled={busy} />
      </View>

      <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <Text variant="heading">Recharge wallet</Text>
        <Text style={{ color: theme.textSecondary }}>Enter an amount in rupees. The backend validates its configured amount limits.</Text>
        <TextInput
          accessibilityLabel="Recharge amount in rupees"
          keyboardType="decimal-pad"
          value={amount}
          editable={!createAttempt && !busy}
          onChangeText={(value) => {
            offersRequestRef.current += 1;
            setOffersLoading(false);
            setRechargeOffers(null);
            setOffersAmountPaise(null);
            setOffersError('');
            setAmount(value);
            setError('');
          }}
          placeholder="Amount in ₹"
          placeholderTextColor={theme.textSecondary}
          style={[styles.amountInput, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background }]}
        />
        <ActionButton title={offersLoading ? 'Loading recharge offers…' : 'Preview recharge offers'} onPress={() => void previewRechargeOffers()} disabled={offersLoading || parseRechargeAmountToPaise(amount) === null} />
        {offersError ? <StatePanel kind="error" title="Recharge offers could not load" message={offersError} /> : null}
        {rechargeOffers && offersAmountPaise !== null ? (
          <View style={styles.credits}>
            <Text variant="heading">Offers for {formatRupees(offersAmountPaise)}</Text>
            {rechargeOffers.length === 0 ? <Text style={{ color: theme.textSecondary }}>No eligible recharge offers for this amount.</Text> : rechargeOffers.map((offer) => (
              <View key={offer.id} style={styles.credits}>
                <Text variant="heading">{offer.name}</Text>
                {offer.description ? <Text style={{ color: theme.textSecondary }}>{offer.description}</Text> : null}
                <Text style={{ color: theme.primary, fontWeight: '700' }}>Estimated recharge bonus: {formatRupees(offer.estimatedSavingsPaise)}</Text>
                {offer.selectedForTransaction ? <Text>Selected for this recharge preview</Text> : null}
              </View>
            ))}
          </View>
        ) : null}
        {checkoutAttempt && !checkoutAttempt.result ? (
          <ActionButton
            title={busy ? 'Checking payment status…' : paymentState === 'authorized' || paymentState === 'reconciliation_required' ? 'Check payment status' : paymentState === 'failed' || paymentState === 'not_attempted' ? 'Resume payment' : 'Check status before resuming'}
            onPress={() => void refreshRecharge(checkoutAttempt.recharge.id, paymentState !== 'authorized' && paymentState !== 'reconciliation_required')}
            disabled={busy}
          />
        ) : checkoutAttempt?.result ? (
          <>
            <ActionButton title={busy ? 'Verifying payment…' : 'Retry verification'} onPress={retryVerification} disabled={busy} />
            <ActionButton title={busy ? 'Checking status…' : 'Check provider status'} onPress={() => void refreshRecharge(checkoutAttempt.recharge.id)} disabled={busy} />
          </>
        ) : (
          <ActionButton
            title={busy ? 'Please wait…' : createAttempt ? 'Retry recharge request' : 'Continue to payment'}
            onPress={requestRecharge}
            disabled={busy || (!createAttempt && (Boolean(pendingRechargeId) || recharges.some(({ status }) => status !== 'settled' && status !== 'abandoned') || parseRechargeAmountToPaise(amount) === null))}
          />
        )}
      </View>

      {paymentState === 'authorized' ? <StatePanel title="Payment awaiting capture" message="Razorpay reports an authorized payment. Do not start another payment; check status again for capture and settlement." /> : null}
      {paymentState === 'failed' ? <StatePanel kind="error" title="Payment attempt failed" message="The backend confirms the attempt failed. You can retry using the existing Razorpay order." /> : null}
      {paymentState === 'not_attempted' ? <StatePanel title="No payment attempt found" message="Razorpay reports no authorized or captured payment for this order. Resuming uses the existing order." /> : null}
      {paymentState === 'not_checked' ? <StatePanel title="Payment status needs checking" message="The checkout was interrupted or dismissed. The recharge is preserved; check provider status before resuming." /> : null}
      {paymentState === 'status_unavailable' ? <StatePanel kind="error" title="Payment status needs checking" message="Provider status could not be confirmed. The pending recharge is preserved; check status before resuming or creating another recharge." /> : null}
      {reconciliationRequired ? <StatePanel title="Reconciliation required" message="The payment needs backend review. This app will not issue wallet credit or start another recharge while it remains unresolved." /> : null}
      {error ? <StatePanel kind="error" title="Wallet update needs attention" message={error} /> : null}
      {pendingRechargeId && !recharges.some(({ id }) => id === pendingRechargeId) ? (
        <ActionButton title={busy ? 'Checking payment status…' : 'Check pending recharge status'} onPress={() => void refreshRecharge(pendingRechargeId)} disabled={busy} />
      ) : null}

      <Text variant="heading">Recharge history</Text>
      {recharges.length === 0 ? (
        <StatePanel title="No recharges yet" message="Completed and pending recharge attempts will appear here." />
      ) : recharges.map((recharge) => (
        <View key={recharge.id} style={[styles.transaction, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <View style={styles.transactionTitle}>
            <Text variant="heading">{formatRupees(recharge.amountPaise)}</Text>
            <Text style={{ color: isRechargeSettled(recharge) ? theme.primary : theme.textSecondary, fontWeight: '700' }}>
              {describeRechargeStatus(recharge)}
            </Text>
          </View>
          {isRechargeSettled(recharge) ? (
            <View style={styles.credits}>
              <Text>Principal credit: {formatRupees(recharge.principalAmountPaise ?? recharge.amountPaise)}</Text>
              {recharge.bonusAmountPaise !== undefined && recharge.bonusAmountPaise > 0
                ? <Text>Bonus credit: {formatRupees(recharge.bonusAmountPaise)}</Text>
                : null}
            </View>
          ) : null}
          <Text style={{ color: theme.textSecondary }}>
            {new Date(recharge.settledAt ?? recharge.createdAt).toLocaleString(undefined, { timeZone: 'Asia/Kolkata' })}
          </Text>
          {recharge.status !== 'settled' && recharge.status !== 'abandoned' ? (
            <ActionButton title={busy ? 'Checking payment status…' : 'Check payment status'} onPress={() => void refreshRecharge(recharge.id)} disabled={busy} />
          ) : null}
        </View>
      ))}

      <Text variant="heading">Transaction history</Text>
      {transactions.length === 0 ? (
        <StatePanel title="No transactions yet" message="Wallet transactions will appear here." />
      ) : transactions.map((transaction) => (
        <View key={transaction._id} style={[styles.transaction, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <View style={styles.transactionTitle}>
            <Text variant="heading">{transactionTypeLabel(transaction.type)}</Text>
            <Text style={{ color: transaction.balanceDeltaPaise >= 0 ? theme.primary : theme.danger, fontWeight: '700' }}>
              {transaction.balanceDeltaPaise >= 0 ? '+' : '−'}{formatRupees(Math.abs(transaction.balanceDeltaPaise))}
            </Text>
          </View>
          <Text>{transaction.reason}</Text>
          <Text style={{ color: theme.textSecondary }}>{new Date(transaction.createdAt).toLocaleString(undefined, { timeZone: 'Asia/Kolkata' })}</Text>
        </View>
      ))}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.two, paddingTop: Spacing.two },
  card: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
  amountInput: { minHeight: 52, borderWidth: 1, borderRadius: 12, paddingHorizontal: Spacing.three, fontSize: 18 },
  transaction: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
  transactionTitle: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: Spacing.two },
  credits: { gap: Spacing.one },
  checkoutHeader: { gap: Spacing.two },
  checkout: { flex: 1, minHeight: 400 },
});

function transactionTypeLabel(type: WalletTransaction['type']): string {
  switch (type) {
    case 'admin_credit': return 'Admin credit';
    case 'admin_debit': return 'Admin debit';
    case 'delivery_debit': return 'Delivery debit';
    case 'recharge_principal_credit': return 'Recharge principal';
    case 'recharge_bonus_credit': return 'Recharge bonus';
    case 'reward_credit': return 'Milestone reward';
  }
}
