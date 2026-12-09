import { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useNotification } from '@/components/ui/notification-popup';
import { useTheme } from '@/hooks/use-theme';

import { Text } from './text';

type StatePanelProps = { title: string; message: string; kind?: 'loading' | 'error' | 'empty' | 'success' };

export function StatePanel({ title, message, kind = 'empty' }: StatePanelProps) {
  const theme = useTheme();
  const { showNotification } = useNotification();

  useEffect(() => {
    if (kind === 'success') showNotification({ kind: 'success', title, message });
    if (kind === 'error') showNotification({ kind: 'error', title, message });
  }, [kind, message, showNotification, title]);

  if (kind === 'success' || kind === 'error') return null;

  return (
    <View accessibilityLiveRegion="polite" style={[styles.panel, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
      {kind === 'loading' && <ActivityIndicator color={theme.primary} />}
      <Text variant="heading" style={{ color: theme.text }}>{title}</Text>
      <Text style={{ color: theme.textSecondary, textAlign: 'center' }}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { padding: Spacing.four, borderWidth: 1, borderRadius: 16, alignItems: 'center', gap: Spacing.two },
});
