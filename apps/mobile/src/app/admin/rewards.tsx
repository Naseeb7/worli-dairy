import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { StyleSheet, Switch, TextInput, View } from 'react-native';

import type { AdminRewardConfigurationContract } from '@worli-dairy/shared';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { getAdminRewardConfiguration, updateAdminRewardConfiguration } from '@/features/admin/api';
import { formatRupees } from '@/features/consumer/format';
import { useTheme } from '@/hooks/use-theme';

type RewardMilestoneDraft = { deliveryCount: number; enabled: boolean; value: string };

function amountToPaise(value: string): number | null {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) return null;
  const [rupees, paise = ''] = value.trim().split('.');
  const amount = Number(rupees) * 100 + Number(paise.padEnd(2, '0'));
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

function draftsFromConfiguration(configuration: AdminRewardConfigurationContract): RewardMilestoneDraft[] {
  return configuration.milestones.map((milestone) => ({
    deliveryCount: milestone.deliveryCount,
    enabled: milestone.enabled,
    value: milestone.valuePaise === undefined ? '' : (milestone.valuePaise / 100).toFixed(2),
  }));
}

export default function AdminRewardsScreen() {
  const theme = useTheme();
  const { accessToken, signOut } = useSession();
  const [configuration, setConfiguration] = useState<AdminRewardConfigurationContract | null>(null);
  const [draft, setDraft] = useState<RewardMilestoneDraft[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const load = useCallback(async () => {
    if (!accessToken) { setLoading(false); setError('An Admin session is required.'); return; }
    setLoading(true); setError('');
    try {
      const current = await getAdminRewardConfiguration(accessToken);
      setConfiguration(current);
      setDraft(draftsFromConfiguration(current));
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load reward configuration.');
    } finally { setLoading(false); }
  }, [accessToken, signOut]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  function patchDraft(deliveryCount: number, patch: Partial<RewardMilestoneDraft>) {
    setDraft((current) => current.map((item) => item.deliveryCount === deliveryCount ? { ...item, ...patch } : item));
  }

  async function save() {
    if (!accessToken || busy) return;
    const milestones: AdminRewardConfigurationContract['milestones'] = [];
    for (const item of draft) {
      const valuePaise = item.value.trim() ? amountToPaise(item.value) : null;
      if (item.enabled && valuePaise === null) {
        setError(`Enter a positive reward value for the ${item.deliveryCount}-day milestone.`);
        return;
      }
      if (item.value.trim() && valuePaise === null) {
        setError(`Enter a valid rupee amount for the ${item.deliveryCount}-day milestone.`);
        return;
      }
      milestones.push({ deliveryCount: item.deliveryCount, rewardType: 'wallet_credit', enabled: item.enabled, ...(valuePaise === null ? {} : { valuePaise }) });
    }
    setBusy(true); setError(''); setSuccess('');
    try {
      const saved = await updateAdminRewardConfiguration(accessToken, milestones);
      setConfiguration(saved); setDraft(draftsFromConfiguration(saved));
      setSuccess('Reward milestone configuration saved by the backend.');
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not save reward configuration.');
    } finally { setBusy(false); }
  }

  if (loading) return <AppScreen><StatePanel kind="loading" title="Loading rewards configuration" message="Getting the configured milestones from the backend." /></AppScreen>;
  return <AppScreen>
    <Text variant="title">Reward configuration</Text>
    <Text style={{ color: theme.textSecondary }}>Supported rewards are wallet credits only. Backend configuration controls eligibility and award processing.</Text>
    {error ? <StatePanel kind="error" title="Reward configuration needs attention" message={error} /> : null}
    {success ? <StatePanel kind="success" title="Configuration saved" message={success} /> : null}
    {configuration ? <Text>Configuration revision: {configuration.revision}</Text> : null}
    {!configuration || draft.length === 0 ? <StatePanel title="No milestone configuration" message="No reward milestone configuration was returned." /> : draft.map((item) => {
      const existing = configuration.milestones.find((milestone) => milestone.deliveryCount === item.deliveryCount);
      return <View key={item.deliveryCount} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <View style={styles.row}>
          <Text variant="heading">{item.deliveryCount}-day milestone</Text>
          <Switch value={item.enabled} onValueChange={(enabled) => patchDraft(item.deliveryCount, { enabled })} disabled={busy} />
        </View>
        <Text>Reward type: wallet credit</Text>
        <TextInput accessibilityLabel={`${item.deliveryCount}-day wallet credit in rupees`} keyboardType="decimal-pad" value={item.value} onChangeText={(value) => patchDraft(item.deliveryCount, { value })} placeholder="Reward amount in ₹" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
        {existing?.valuePaise !== undefined ? <Text style={{ color: theme.textSecondary }}>Configured value: {formatRupees(existing.valuePaise)}</Text> : null}
        {!item.enabled ? <Text style={{ color: theme.textSecondary }}>Disabled milestone; no reward is awarded while disabled.</Text> : null}
      </View>;
    })}
    <ActionButton title={busy ? 'Saving…' : 'Save reward configuration'} disabled={busy || !configuration} onPress={() => void save()} />
  </AppScreen>;
}

const styles = StyleSheet.create({
  card: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 10, paddingHorizontal: Spacing.three },
});
