import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { Text } from './text';

type StatePanelProps = { title: string; message: string; kind?: 'loading' | 'error' | 'empty' | 'success' };

export function StatePanel({ title, message, kind = 'empty' }: StatePanelProps) {
  const theme = useTheme();
  return (
    <View accessibilityLiveRegion="polite" style={[styles.panel, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
      {kind === 'loading' && <ActivityIndicator color={theme.primary} />}
      <Text variant="heading" style={{ color: kind === 'error' ? theme.danger : kind === 'success' ? theme.primary : theme.text }}>{title}</Text>
      <Text style={{ color: theme.textSecondary, textAlign: 'center' }}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { padding: Spacing.four, borderWidth: 1, borderRadius: 16, alignItems: 'center', gap: Spacing.two },
});
