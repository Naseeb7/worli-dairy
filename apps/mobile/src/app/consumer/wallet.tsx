import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { useSession } from '@/features/auth/session-context';
import { isUnauthorizedError } from '@/features/auth/api';
import { formatRupees } from '@/features/consumer/format';
import { getWallet, listWalletTransactions } from '@/features/consumer/api';
import type { Wallet, WalletTransaction } from '@/features/consumer/types';
import { useTheme } from '@/hooks/use-theme';
import { ConsumerSignInPrompt } from '@/components/consumer-sign-in-prompt';

export default function ConsumerWalletScreen() {
  const theme = useTheme();
  const { accessToken, signOut } = useSession();
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    setError('');
    try {
      const [balance, history] = await Promise.all([
        getWallet(accessToken),
        listWalletTransactions(accessToken),
      ]);
      setWallet(balance);
      setTransactions(history);
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load wallet information.');
    } finally {
      setLoading(false);
    }
  }, [accessToken, signOut]);

  useFocusEffect(useCallback(() => {
    void load();
  }, [load]));

  if (!accessToken) return <ConsumerSignInPrompt title="Wallet" />;
  if (loading) return <AppScreen><StatePanel kind="loading" title="Loading wallet" message="Getting your balance and history." /></AppScreen>;
  if (error) return <AppScreen><Text variant="title">Wallet</Text><StatePanel kind="error" title="Wallet could not load" message={error} /><ActionButton onPress={() => void load()} title="Try again" /></AppScreen>;
  if (!wallet) return <AppScreen><StatePanel title="Wallet unavailable" message="No wallet information was returned." /></AppScreen>;

  return (
    <AppScreen>
      <View style={styles.header}>
        <Text variant="title">Wallet</Text>
        <Text style={{ color: theme.textSecondary }}>Current balance</Text>
        <Text variant="title" style={{ color: theme.primary }}>{formatRupees(wallet.balancePaise)}</Text>
      </View>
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
          <Text style={{ color: theme.textSecondary }}>
            {new Date(transaction.createdAt).toLocaleString(undefined, { timeZone: 'Asia/Kolkata' })}
          </Text>
        </View>
      ))}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.two, paddingTop: Spacing.two },
  transaction: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
  transactionTitle: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.two },
});

function transactionTypeLabel(type: WalletTransaction['type']): string {
  switch (type) {
    case 'admin_credit': return 'Admin credit';
    case 'admin_debit': return 'Admin debit';
    case 'delivery_debit': return 'Delivery debit';
  }
}
