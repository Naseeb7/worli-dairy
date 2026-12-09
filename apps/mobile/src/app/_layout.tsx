import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useMemo } from 'react';
import { useColorScheme } from 'react-native';

import '@/global.css';

import { Colors } from '@/constants/theme';
import { NotificationProvider } from '@/components/ui/notification-popup';
import { SessionProvider } from '@/features/auth/session-context';

export default function RootLayout() {
  const scheme = useColorScheme();
  const theme = Colors[scheme === 'dark' ? 'dark' : 'light'];
  const screenOptions = useMemo(() => ({
    headerShown: false,
    contentStyle: { backgroundColor: theme.background },
  }), [theme.background]);
  return (
    <SessionProvider>
      <NotificationProvider>
        <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
        <Stack screenOptions={screenOptions} />
      </NotificationProvider>
    </SessionProvider>
  );
}
