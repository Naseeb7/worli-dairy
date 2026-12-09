import { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { usePreventRemove } from 'expo-router';

import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { BusinessTimeField } from '@/components/ui/business-time-field';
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

function effectiveValues(settings: AdminBusinessSettings) {
  return settings.pendingRevision ?? settings;
}

export default function AdminSettingsScreen() {
  const theme = useTheme();
  const { accessToken, signOut } = useSession();
  const [settings, setSettings] = useState<AdminBusinessSettings | null>(null);
  const [subscriptionCutoff, setSubscriptionCutoff] = useState('');
  const [riderLockout, setRiderLockout] = useState('');
  const [savedValues, setSavedValues] = useState<{ subscriptionCutoff: string; riderLockout: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const hasUnsavedChanges = Boolean(savedValues
    && (subscriptionCutoff !== savedValues.subscriptionCutoff || riderLockout !== savedValues.riderLockout));

  const load = useCallback(async () => {
    if (!accessToken) { setLoading(false); setError('Sign in with an Admin account to view business settings.'); return; }
    setLoading(true); setError('');
    try {
      const current = await getAdminBusinessSettings(accessToken);
      const values = effectiveValues(current);
      setSettings(current);
      setSubscriptionCutoff(values.subscriptionCutoff);
      setRiderLockout(values.riderLockout);
      setSavedValues({ subscriptionCutoff: values.subscriptionCutoff, riderLockout: values.riderLockout });
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load business settings. Try again.');
    } finally { setLoading(false); }
  }, [accessToken, signOut]);

  useEffect(() => { void load(); }, [load]);

  usePreventRemove(hasUnsavedChanges && !busy, ({ repeat }) => {
      Alert.alert('Discard unsaved changes?', 'Your business settings edits have not been saved.', [
        { text: 'Keep editing', style: 'cancel' },
        { text: 'Discard and leave', style: 'destructive', onPress: () => { setSavedValues({ subscriptionCutoff, riderLockout }); repeat(); } },
      ]);
  });

  async function save() {
    if (!accessToken || busy) return;
    if (!isBusinessTime(subscriptionCutoff) || !isBusinessTime(riderLockout)) {
      setError('Choose valid times for both fields.'); return;
    }
    setBusy(true); setError(''); setSuccess('');
    try {
      const updated = await updateAdminBusinessSettings(accessToken, { subscriptionCutoff, riderLockout });
      const values = effectiveValues(updated);
      setSettings(updated);
      setSubscriptionCutoff(values.subscriptionCutoff);
      setRiderLockout(values.riderLockout);
      setSavedValues({ subscriptionCutoff: values.subscriptionCutoff, riderLockout: values.riderLockout });
      setSuccess(updated.pendingRevision
        ? `Saved. The new times take effect ${new Date(updated.pendingRevision.effectiveAt).toLocaleString('en-IN', { timeZone: updated.pendingRevision.timezone })}.`
        : 'Business settings saved.');
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Settings could not be saved. Check your connection and try again.');
    } finally { setBusy(false); }
  }

  if (loading) return <AppScreen><StatePanel kind="loading" title="Loading business settings" message="Getting configured delivery cutoffs." /></AppScreen>;
  const timezone = settings?.timezone ?? '';
  const timezoneLabel = timezone === 'Asia/Kolkata' ? 'IST (Asia/Kolkata)' : timezone || 'timezone unavailable';

  return <AppScreen>
    <Text style={{ color: theme.textSecondary }}>Times use the configured business timezone. These settings control delivery-change cutoffs and Rider lockout.</Text>
    {settings ? <>
      <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <Text variant="heading">Active settings · {timezoneLabel}</Text>
        <Text>Consumer delivery-change cutoff: {settings.subscriptionCutoff}</Text>
        <Text>Rider lockout: {settings.riderLockout}</Text>
      </View>
      {settings.pendingRevision ? <View style={[styles.card, { backgroundColor: theme.backgroundSelected, borderColor: theme.border }]}>
        <Text variant="heading">Pending settings · Revision {settings.pendingRevision.revision}</Text>
        <Text>Effective at: {new Date(settings.pendingRevision.effectiveAt).toLocaleString('en-IN', { timeZone: settings.pendingRevision.timezone })}</Text>
        <Text>Consumer delivery-change cutoff: {settings.pendingRevision.subscriptionCutoff}</Text>
        <Text>Rider lockout: {settings.pendingRevision.riderLockout}</Text>
        <Text>Timezone: {settings.pendingRevision.timezone}</Text>
      </View> : null}
      <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <Text variant="heading">Update cutoff and lockout</Text>
        <Text>Choose 24-hour times in {timezoneLabel}. Scheduled changes take effect at the time shown above.</Text>
        <BusinessTimeField label="Consumer delivery-change cutoff" value={subscriptionCutoff} onChange={setSubscriptionCutoff} />
        <BusinessTimeField label="Rider lockout" value={riderLockout} onChange={setRiderLockout} />
        {error ? <Text accessibilityRole="alert" style={{ color: theme.danger }}>{error}</Text> : null}
        {success ? <StatePanel kind="success" title="Settings saved" message={success} /> : null}
        <ActionButton title={busy ? 'Saving…' : hasUnsavedChanges ? 'Save business settings' : success ? 'Saved' : 'Save business settings'} disabled={busy || !hasUnsavedChanges} onPress={() => void save()} />
        <ActionButton title="Reload settings" disabled={busy || hasUnsavedChanges} style={{ backgroundColor: theme.secondaryAction }} onPress={() => void load()} />
      </View>
    </> : <>
      <StatePanel kind="error" title="Business settings unavailable" message={error || 'No business settings were returned.'} />
      <ActionButton title="Try again" disabled={loading} onPress={() => void load()} />
    </>}
  </AppScreen>;
}

const styles = StyleSheet.create({
  card: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
});
