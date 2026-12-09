import { useRef, useState } from 'react';
import { StyleSheet, TextInput } from 'react-native';

import type { AdminRiderContract } from '@worli-dairy/shared';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { ApiClientError } from '@/services/api-client';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { createAdminRider } from '@/features/admin/api';
import { useTheme } from '@/hooks/use-theme';

export default function AdminRiderCreationScreen() {
  const theme = useTheme();
  const { accessToken, signOut } = useSession();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [rider, setRider] = useState<AdminRiderContract | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState('');

  async function submit() {
    if (busyRef.current) return;
    const normalizedName = name.trim();
    const normalizedPhone = phone.replace(/\D/g, '');
    if (!normalizedName || normalizedName.length > 100) {
      setError('Enter a rider name between 1 and 100 characters.');
      return;
    }
    if (normalizedPhone.length < 10 || normalizedPhone.length > 15) {
      setError('Enter a phone number containing 10 to 15 digits.');
      return;
    }
    if (!accessToken) {
      setError('An Admin session is required to create a rider.');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError('');
    setRider(null);
    try {
      setRider(await createAdminRider(accessToken, { name: normalizedName, phone: normalizedPhone }));
      setName('');
      setPhone('');
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      if (cause instanceof ApiClientError && cause.response?.error.code === 'USER_PHONE_EXISTS') {
        setError('A user with this phone number already exists.');
      } else {
        setError(cause instanceof Error ? cause.message : 'Could not create the rider.');
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <AppScreen>
      <Text variant="title">Create rider</Text>
      <Text>Enter the rider name and phone number required by the backend.</Text>
      <TextInput accessibilityLabel="Rider name" maxLength={101} onChangeText={setName} placeholder="Name" placeholderTextColor={theme.textSecondary} value={name} style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]} />
      <TextInput accessibilityLabel="Rider phone" keyboardType="phone-pad" onChangeText={setPhone} placeholder="Phone number" placeholderTextColor={theme.textSecondary} value={phone} style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]} />
      {error ? <StatePanel kind="error" title="Rider could not be created" message={error} /> : null}
      {rider ? <StatePanel kind="success" title="Rider created" message={`${rider.name} · ${rider.phone}`} /> : null}
      <ActionButton title={busy ? 'Creating…' : 'Create rider'} disabled={busy} onPress={() => void submit()} />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  input: { minHeight: 48, borderWidth: 1, borderRadius: 10, paddingHorizontal: Spacing.three },
});
