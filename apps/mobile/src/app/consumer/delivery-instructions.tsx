import { useEffect, useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { ConsumerSignInPrompt } from '@/components/consumer-sign-in-prompt';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { getConsumerDeliveryInstructions, updateConsumerDeliveryInstructions } from '@/features/consumer/api';
import { useTheme } from '@/hooks/use-theme';
import { useNotification } from '@/components/ui/notification-popup';

export default function ConsumerDeliveryInstructionsScreen() {
  const { accessToken, user } = useSession();
  if (!accessToken || !user) return <ConsumerSignInPrompt title="Delivery instructions" />;
  return <ConsumerDeliveryInstructionsSession key={`${user.id}:${accessToken}`} accessToken={accessToken} />;
}

function ConsumerDeliveryInstructionsSession({ accessToken }: { accessToken: string }) {
  const theme = useTheme();
  const { showNotification } = useNotification();
  const { signOut } = useSession();
  const [draft, setDraft] = useState('');
  const [savedValue, setSavedValue] = useState<string | null | undefined>();
  const [address, setAddress] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState('');
  const [loadVersion, setLoadVersion] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    void getConsumerDeliveryInstructions(accessToken).then((result) => {
      if (!active) return;
      const instructions = result.deliveryInstructions ?? null;
      setAddress(result.address);
      setSavedValue(instructions);
      setDraft(instructions ?? '');
    }).catch((cause: unknown) => {
      if (!active) return;
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load delivery instructions.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [accessToken, loadVersion, signOut]);

  if (loading) return <AppScreen><StatePanel kind="loading" title="Loading delivery instructions" message="Getting your saved address and instructions." /></AppScreen>;
  if (error && savedValue === undefined) return (
    <AppScreen>
      <Text variant="title">Delivery instructions</Text>
      <StatePanel kind="error" title="Instructions could not load" message={error} />
      <ActionButton title="Try again" onPress={() => setLoadVersion((version) => version + 1)} />
    </AppScreen>
  );

  async function save(value: string | null) {
    if (busyRef.current) return;
    if (value !== null && value.length > 1000) {
      setError('Delivery instructions must be 1000 characters or fewer.');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await updateConsumerDeliveryInstructions(accessToken, value);
      const confirmed = result.deliveryInstructions ?? null;
      setAddress(result.address);
      setSavedValue(confirmed);
      setDraft(confirmed ?? '');
      showNotification({ kind: 'success', title: 'Updated', message: confirmed === null ? 'Delivery instructions cleared.' : 'Delivery instructions saved.' });
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not update delivery instructions.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <AppScreen>
      <Text variant="title">Delivery instructions</Text>
      {address ? <Text>Delivery address: {address}</Text> : null}
      {savedValue ? (
        <View style={[styles.saved, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Text variant="heading">Currently saved instructions</Text>
          <Text>{savedValue}</Text>
        </View>
      ) : <StatePanel title="No instructions saved" message="There are no saved delivery instructions for your address." />}
      <TextInput
        accessibilityLabel="Delivery instructions"
        accessibilityHint="Enter instructions for the delivery rider."
        maxLength={1001}
        multiline
        onChangeText={setDraft}
        placeholder="For example, building entrance or drop-off guidance"
        placeholderTextColor={theme.textSecondary}
        value={draft}
        editable={!busy}
        style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]}
      />
      <Text style={{ color: theme.textSecondary }}>{draft.length}/1000 characters</Text>
      {error ? <StatePanel kind="error" title="Update failed" message={error} /> : null}
      <ActionButton title={busy ? 'Saving…' : 'Save instructions'} disabled={busy || draft.trim().length === 0} onPress={() => void save(draft.trim())} />
      <ActionButton title={busy ? 'Updating…' : 'Clear saved instructions'} disabled={busy} onPress={() => void save(null)} />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  saved: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
  input: { minHeight: 120, borderWidth: 1, borderRadius: 10, padding: Spacing.three, textAlignVertical: 'top' },
});
