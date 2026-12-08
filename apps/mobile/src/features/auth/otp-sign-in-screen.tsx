import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import type { UserRole } from '@/types/api';
import { requestOtp } from './api';
import { WORKSPACE_PATHS } from './role-access';
import { useSession } from './session-context';
import { useTheme } from '@/hooks/use-theme';

const roleLabels: Record<UserRole, string> = {
  consumer: 'CONSUMER',
  rider: 'RIDER',
  admin: 'ADMIN',
};

export function OtpSignInScreen({ role }: { role: UserRole }) {
  const theme = useTheme();
  const router = useRouter();
  const { signIn } = useSession();
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [otpRequested, setOtpRequested] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  async function handleRequestOtp() {
    if (busyRef.current) return;
    busyRef.current = true;
    setError('');
    setMessage('');
    setBusy(true);
    try {
      setMessage(await requestOtp(phone.trim()));
      setOtpRequested(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not request a code. Try again.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function handleSignIn() {
    if (busyRef.current) return;
    busyRef.current = true;
    setError('');
    setBusy(true);
    try {
      await signIn(phone.trim(), otp.trim(), role);
      router.replace(WORKSPACE_PATHS[role]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not sign in. Try again.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <AppScreen>
      <View style={styles.header}>
        <Text variant="caption" style={{ color: theme.primary, fontWeight: '700' }}>{roleLabels[role]}</Text>
        <Text variant="title">Sign in</Text>
        <Text style={{ color: theme.textSecondary }}>Use the phone number on your Worli Dairy account.</Text>
        <Text style={{ color: theme.textSecondary }}>For seeded demo accounts, use assignment OTP 123456.</Text>
      </View>
      <TextInput
        accessibilityLabel="Phone number"
        autoComplete="tel"
        keyboardType="phone-pad"
        onChangeText={setPhone}
        placeholder="Phone number"
        placeholderTextColor={theme.textSecondary}
        style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]}
        value={phone}
      />
      {!otpRequested ? (
        <ActionButton disabled={busy || phone.trim().length === 0} onPress={handleRequestOtp} title={busy ? 'Requesting…' : 'Request sign-in code'} />
      ) : (
        <>
          {message ? <StatePanel title="Code requested" message={message} /> : null}
          <TextInput
            accessibilityLabel="One-time code"
            autoComplete="one-time-code"
            keyboardType="number-pad"
            maxLength={6}
            onChangeText={setOtp}
            placeholder="6-digit code"
            placeholderTextColor={theme.textSecondary}
            style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]}
            value={otp}
          />
          <ActionButton disabled={busy || otp.trim().length !== 6} onPress={handleSignIn} title={busy ? 'Signing in…' : 'Continue'} />
        </>
      )}
      {error ? <StatePanel kind="error" title="Sign-in failed" message={error} /> : null}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.two, paddingTop: Spacing.four, paddingBottom: Spacing.two },
  input: { minHeight: 52, borderWidth: 1, borderRadius: 12, paddingHorizontal: Spacing.three },
});
