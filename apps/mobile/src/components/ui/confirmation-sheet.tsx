import type { ReactNode } from 'react';
import { Modal, StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { ActionButton } from './action-button';
import { NotificationViewport } from './notification-popup';
import { Text } from './text';

export function ConfirmationSheet({ visible, title, summary, confirmLabel = 'Confirm', saving = false, error, children, onConfirm, onCancel }: {
  visible: boolean;
  title: string;
  summary: string;
  confirmLabel?: string;
  saving?: boolean;
  error?: string;
  children?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const theme = useTheme();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={() => { if (!saving) onCancel(); }}>
      <View style={[styles.scrim, { backgroundColor: theme.scrim }]}>
        <View style={[styles.sheet, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Text variant="heading">{title}</Text>
          <Text style={{ color: theme.textSecondary }}>{summary}</Text>
          {children}
          {error ? <Text accessibilityRole="alert" style={{ color: theme.danger }}>{error}</Text> : null}
          <ActionButton title={saving ? 'Saving…' : confirmLabel} disabled={saving} onPress={onConfirm} />
          <ActionButton title="Cancel" disabled={saving} onPress={onCancel} />
        </View>
        <NotificationViewport />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, justifyContent: 'flex-end' },
  sheet: { padding: Spacing.four, gap: Spacing.three, borderWidth: 1, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
});
