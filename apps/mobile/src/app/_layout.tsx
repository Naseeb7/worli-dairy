import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useMemo } from 'react';

import '@/global.css';

import { Colors } from '@/constants/theme';
import { NotificationProvider } from '@/components/ui/notification-popup';
import { SessionProvider } from '@/features/auth/session-context';

export default function RootLayout() {
  const theme = Colors.light;
  const screenOptions = useMemo(() => ({
    headerShown: false,
    contentStyle: { backgroundColor: theme.background },
  }), [theme.background]);
  return (
    <SessionProvider>
      <NotificationProvider>
        <StatusBar style="dark" />
        <Stack screenOptions={screenOptions}>
          <Stack.Screen name="index" options={{ headerShown: true, title: 'Worli Dairy' }} />
          <Stack.Screen name="sign-in" options={{ headerShown: true, title: 'Sign in' }} />
          <Stack.Screen name="consumer" options={{ headerShown: false }} />
          <Stack.Screen name="rider" options={{ headerShown: false }} />
          <Stack.Screen name="admin" options={{ headerShown: false }} />
        </Stack>
      </NotificationProvider>
    </SessionProvider>
  );
}
