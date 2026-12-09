import { useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { ConsumerSignInPrompt } from '@/components/consumer-sign-in-prompt';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { updateConsumerDeliveryInstructions } from '@/features/consumer/api';
import { useTheme } from '@/hooks/use-theme';

export default function ConsumerDeliveryInstructionsScreen() {
  const { accessToken, user } = useSession();
  if (!accessToken || !user) return <ConsumerSignInPrompt title="Delivery instructions" />;
  return <ConsumerDeliveryInstructionsSession key={`${user.id}:${accessToken}`} accessToken={accessToken} />;
}

function ConsumerDeliveryInstructionsSession({ accessToken }: { accessToken: string }) {
  const theme = useTheme();
  const { signOut } = useSession();
  const [draft, setDraft] = useState('');
  const [savedValue, setSavedValue] = useState<string | null | undefined>();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function save(value: string | null) {
    if (busyRef.current) return;
    if (value !== null && value.length > 1000) {
      setError('Delivery instructions must be 1000 characters or fewer.');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await updateConsumerDeliveryInstructions(accessToken, value);
      const confirmed = result.deliveryInstructions ?? null;
      setSavedValue(confirmed);
      setDraft(confirmed ?? '');
      setNotice(confirmed === null ? 'Delivery instructions cleared.' : 'Delivery instructions saved.');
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
      {savedValue === undefined ? (
        <StatePanel title="Saved value unavailable" message="The current Consumer API can update instructions but does not expose the saved value for loading. Saving or clearing below will show the value returned by the backend." />
      ) : (
        <View style={[styles.saved, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Text variant="heading">Currently saved instructions</Text>
          <Text>{savedValue || 'No delivery instructions are saved.'}</Text>
        </View>
      )}
      <TextInput
        accessibilityLabel="Delivery instructions"
        accessibilityHint="Enter instructions for the delivery rider."
        maxLength={1000}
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
      {notice ? <StatePanel kind="success" title="Updated" message={notice} /> : null}
      <ActionButton title={busy ? 'Saving…' : 'Save instructions'} disabled={busy || draft.trim().length === 0} onPress={() => void save(draft.trim())} />
      <ActionButton title={busy ? 'Updating…' : 'Clear saved instructions'} disabled={busy} onPress={() => void save(null)} />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  saved: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
  input: { minHeight: 120, borderWidth: 1, borderRadius: 10, padding: Spacing.three, textAlignVertical: 'top' },
});
