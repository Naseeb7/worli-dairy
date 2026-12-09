import DateTimePicker from '@expo/ui/community/datetime-picker';
import { useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { ActionButton } from './action-button';
import { Text } from './text';

export function DateField({ label, value, onChange, minimumDate, optional = false, allowPast = false }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  minimumDate?: string;
  optional?: boolean;
  allowPast?: boolean;
}) {
  const theme = useTheme();
  const [visible, setVisible] = useState(false);
  const initialDate = parseDate(value) ?? parseDate(minimumDate ?? '') ?? new Date();
  const minimum = parseDate(minimumDate ?? '') ?? (allowPast ? undefined : startOfToday());
  const changeDate = (date: string) => {
    if (!parseDate(date) || (minimum && date < formatDate(minimum))) return;
    onChange(date);
  };
  const selectDate = (_event: unknown, date?: Date) => {
    if (date) changeDate(formatDate(date));
    setVisible(false);
  };

  return (
    <View style={styles.container}>
      <Text>{label}</Text>
      {Platform.OS === 'web' ? (
        <TextInput
          accessibilityLabel={label}
          value={value}
          onChangeText={changeDate}
          placeholder={optional ? 'Choose a date (optional)' : 'Choose a date'}
          style={[styles.field, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]}
          {...({ type: 'date' } as object)}
        />
      ) : (
        <Pressable accessibilityRole="button" onPress={() => setVisible(true)} style={[styles.field, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Text style={{ color: value ? theme.text : theme.textSecondary }}>{value || (optional ? 'Choose a date (optional)' : 'Choose a date')}</Text>
        </Pressable>
      )}
      {optional && value ? <ActionButton title="Use suggested date" onPress={() => onChange('')} /> : null}
      {Platform.OS === 'android' && visible ? (
        <DateTimePicker
          mode="date"
          presentation="dialog"
          value={initialDate}
          {...(minimum ? { minimumDate: minimum } : {})}
          onValueChange={selectDate}
          onDismiss={() => setVisible(false)}
        />
      ) : null}
      {Platform.OS === 'ios' ? (
        <Modal visible={visible} transparent animationType="slide" onRequestClose={() => setVisible(false)}>
          <View style={[styles.scrim, { backgroundColor: theme.scrim }]}>
            <View style={[styles.sheet, { backgroundColor: theme.backgroundElement }]}>
              <Text variant="heading">{label}</Text>
            <DateTimePicker
              mode="date"
              display="inline"
              presentation="inline"
              value={initialDate}
              {...(minimum ? { minimumDate: minimum } : {})}
              onValueChange={selectDate}
              onDismiss={() => setVisible(false)}
            />
            <ActionButton title="Done" onPress={() => setVisible(false)} />
            </View>
          </View>
        </Modal>
      ) : null}
    </View>
  );
}

function parseDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
}

function formatDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function startOfToday(): Date {
  const today = new Date();
  return new Date(today.getFullYear(), today.getMonth(), today.getDate());
}

const styles = StyleSheet.create({
  container: { gap: Spacing.one },
  field: { minHeight: 50, justifyContent: 'center', paddingHorizontal: Spacing.three, borderWidth: 1, borderRadius: 12 },
  scrim: { flex: 1, justifyContent: 'flex-end' },
  sheet: { padding: Spacing.four, gap: Spacing.three, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
});
