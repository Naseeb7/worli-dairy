import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { StyleSheet, TextInput, View } from 'react-native';

import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { getAdminBusinessSettings, updateAdminBusinessSettings, type AdminBusinessSettings } from '@/features/admin/api';
import { useTheme } from '@/hooks/use-theme';

function isBusinessTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export default function AdminSettingsScreen() {
  const theme = useTheme();
  const { accessToken, signOut } = useSession();
  const [settings, setSettings] = useState<AdminBusinessSettings | null>(null);
  const [subscriptionCutoff, setSubscriptionCutoff] = useState('');
  const [riderLockout, setRiderLockout] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const load = useCallback(async () => {
    if (!accessToken) { setLoading(false); setError('An Admin session is required.'); return; }
    setLoading(true); setError('');
    try {
      const current = await getAdminBusinessSettings(accessToken);
      setSettings(current);
      setSubscriptionCutoff(current.subscriptionCutoff);
      setRiderLockout(current.riderLockout);
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load business settings.');
    } finally { setLoading(false); }
  }, [accessToken, signOut]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  async function save() {
    if (!accessToken || busy) return;
    if (!isBusinessTime(subscriptionCutoff) || !isBusinessTime(riderLockout)) {
      setError('Enter both times in 24-hour HH:mm format.'); return;
    }
    setBusy(true); setError(''); setSuccess('');
    try {
      const updated = await updateAdminBusinessSettings(accessToken, { subscriptionCutoff, riderLockout });
      setSettings(updated);
      setSubscriptionCutoff(updated.subscriptionCutoff);
      setRiderLockout(updated.riderLockout);
      setSuccess('Settings saved. The backend response is now displayed below.');
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Business settings could not be saved.');
    } finally { setBusy(false); }
  }

  if (loading) return <AppScreen><StatePanel kind="loading" title="Loading business settings" message="Getting configured delivery cutoffs." /></AppScreen>;
  const timezoneLabel = settings?.timezone === 'Asia/Kolkata' ? 'IST (Asia/Kolkata)' : settings?.timezone ?? 'timezone unavailable';
  return <AppScreen>
    <Text variant="title">Business settings</Text>
    <Text style={{ color: theme.textSecondary }}>These values configure backend cutoff and lockout behavior. The backend remains authoritative for enforcement.</Text>
    {error ? <StatePanel kind="error" title="Settings need attention" message={error} /> : null}
    {success ? <StatePanel kind="success" title="Settings saved" message={success} /> : null}
    {settings ? <>
      <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <Text variant="heading">Current configured times · {timezoneLabel}</Text>
        <Text>Consumer delivery-change cutoff: {settings.subscriptionCutoff} {timezoneLabel}</Text>
        <Text>Rider lockout: {settings.riderLockout} {timezoneLabel}</Text>
        <Text>Timezone returned by backend: {settings.timezone}</Text>
      </View>
      {settings.pendingRevision ? <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <Text variant="heading">Pending settings revision {settings.pendingRevision.revision}</Text>
        <Text>Effective at: {new Date(settings.pendingRevision.effectiveAt).toLocaleString('en-IN', { timeZone: settings.pendingRevision.timezone })}</Text>
        <Text>Delivery-change cutoff: {settings.pendingRevision.subscriptionCutoff} {settings.pendingRevision.timezone}</Text>
        <Text>Rider lockout: {settings.pendingRevision.riderLockout} {settings.pendingRevision.timezone}</Text>
      </View> : null}
      <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <Text variant="heading">Update cutoff and lockout times</Text>
        <Text>Enter 24-hour HH:mm values in the configured backend timezone ({timezoneLabel}). These changes do not change the timezone.</Text>
        <Text>Consumer delivery-change cutoff</Text>
        <TextInput accessibilityLabel="Consumer delivery-change cutoff in HH:mm" value={subscriptionCutoff} onChangeText={setSubscriptionCutoff} placeholder="HH:mm" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
        <Text>Rider lockout</Text>
        <TextInput accessibilityLabel="Rider lockout in HH:mm" value={riderLockout} onChangeText={setRiderLockout} placeholder="HH:mm" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
        <ActionButton title={busy ? 'Saving…' : 'Save business settings'} disabled={busy} onPress={() => void save()} />
      </View>
    </> : <StatePanel kind="error" title="Settings unavailable" message="No business settings were returned." />}
  </AppScreen>;
}

const styles = StyleSheet.create({
  card: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 10, paddingHorizontal: Spacing.three },
});
