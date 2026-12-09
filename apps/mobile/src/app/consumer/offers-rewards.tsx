import { Link, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ConsumerSignInPrompt } from '@/components/consumer-sign-in-prompt';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { listConsumerEligibleOffers, getConsumerRewardSummary } from '@/features/consumer/api';
import { formatRupees } from '@/features/consumer/format';
import type { ConsumerOfferContract, ConsumerRewardSummaryContract } from '@worli-dairy/shared';
import { useTheme } from '@/hooks/use-theme';

export default function ConsumerOffersRewardsScreen() {
  const theme = useTheme();
  const { accessToken, signOut } = useSession();
  const [offers, setOffers] = useState<ConsumerOfferContract[] | null>(null);
  const [rewards, setRewards] = useState<ConsumerRewardSummaryContract | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    setError('');
    try {
      const [eligibleOffers, rewardSummary] = await Promise.all([
        listConsumerEligibleOffers(accessToken, 'order'),
        getConsumerRewardSummary(accessToken),
      ]);
      setOffers(eligibleOffers);
      setRewards(rewardSummary);
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Offers and rewards could not load.');
    } finally {
      setLoading(false);
    }
  }, [accessToken, signOut]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  if (!accessToken) return <ConsumerSignInPrompt title="Offers & rewards" />;
  if (loading) return <AppScreen><StatePanel kind="loading" title="Loading offers and rewards" message="Getting eligible offers and your delivery progress." /></AppScreen>;
  if (error) return <AppScreen>
    <Text variant="title">Offers & rewards</Text>
    <StatePanel kind="error" title="Offers and rewards could not load" message={error} />
    <ActionButton title="Try again" onPress={() => void load()} />
  </AppScreen>;
  if (!offers || !rewards) return <AppScreen>
    <Text variant="title">Offers & rewards</Text>
    <StatePanel title="Offers and rewards unavailable" message="No offer or reward summary was returned." />
    <ActionButton title="Try again" onPress={() => void load()} />
  </AppScreen>;

  return (
    <AppScreen>
      <View style={styles.header}>
        <Text variant="title">Offers & rewards</Text>
        <Text style={{ color: theme.textSecondary }}>Savings and delivery progress from your account.</Text>
        <ActionButton title="Refresh" onPress={() => void load()} />
      </View>

      <Text variant="heading">Eligible for your next order</Text>
      {offers.length === 0 ? (
        <StatePanel title="No eligible order offers" message="There are no eligible offers for your next scheduled order right now." />
      ) : offers.map((offer) => (
        <View key={offer.id} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Text variant="heading">{offer.name}</Text>
          {offer.description ? <Text style={{ color: theme.textSecondary }}>{offer.description}</Text> : null}
          <Text style={{ color: theme.primary, fontWeight: '700' }}>
            Estimated order savings: {formatRupees(offer.estimatedSavingsPaise)}
          </Text>
          {offer.selectedForTransaction ? <Text>Best eligible offer for your next scheduled order</Text> : null}
          <Text style={{ color: theme.textSecondary }}>Valid until {new Date(offer.endsAt).toLocaleDateString()}</Text>
        </View>
      ))}
      <Text style={{ color: theme.textSecondary }}>
        Recharge bonuses depend on your selected recharge amount. Preview them in your wallet before continuing to payment.
      </Text>
      <Link href="/consumer/wallet" asChild><ActionButton title="View wallet and recharge offers" /></Link>

      <View style={styles.section}>
        <Text variant="heading">Delivery streak</Text>
        <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Text variant="title" style={{ color: theme.primary }}>{rewards.currentStreak}</Text>
          <Text style={{ color: theme.textSecondary }}>Current consecutive successful delivery days</Text>
          {rewards.lastSuccessfulDeliveryDate ? <Text>Last successful delivery: {rewards.lastSuccessfulDeliveryDate}</Text> : null}
          {rewards.nextMilestoneDays !== undefined && rewards.progressToNextMilestone !== undefined ? (
            <Text>
              Next configured milestone: {rewards.progressToNextMilestone} of {rewards.nextMilestoneDays} delivery days
            </Text>
          ) : <Text style={{ color: theme.textSecondary }}>No further milestone is currently configured.</Text>}
        </View>
      </View>

      <View style={styles.section}>
        <Text variant="heading">Earned milestone rewards</Text>
        {rewards.awardedRewards.length === 0 ? (
          <StatePanel title="No rewards earned yet" message="Earned rewards will appear here after they are confirmed by the server." />
        ) : rewards.awardedRewards.map((reward) => (
          <View key={`${reward.milestoneDays}-${reward.deliveryDate}`} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
            <Text variant="heading">{reward.milestoneDays}-day milestone</Text>
            <Text>{formatRupees(reward.rewardValuePaise)} wallet credit</Text>
            <Text style={{ color: theme.textSecondary }}>Reached on {reward.deliveryDate}</Text>
            <Text style={{ color: theme.textSecondary }}>Awarded {new Date(reward.awardedAt).toLocaleString()}</Text>
          </View>
        ))}
      </View>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.two, paddingTop: Spacing.two },
  section: { gap: Spacing.two },
  card: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
});
