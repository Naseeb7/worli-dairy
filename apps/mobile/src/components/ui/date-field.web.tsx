import { useTheme } from '@/hooks/use-theme';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { ActionButton } from './action-button';
import { Text } from './text';

export function DateField({ label, value, onChange, minimumDate, optional = false }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  minimumDate?: string;
  optional?: boolean;
}) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const min = minimumDate ?? formatDate(new Date());
  return (
    <View style={styles.container}>
      <Text>{label}</Text>
      <Pressable accessibilityRole="button" onPress={() => setOpen(true)} style={[styles.field, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        {open ? <input aria-label={label} type="date" min={min} value={value} onChange={(event) => { onChange(event.currentTarget.value); setOpen(false); }} /> : <Text style={{ color: value ? theme.text : theme.textSecondary }}>{value || (optional ? 'Choose a date (optional)' : 'Choose a date')}</Text>}
      </Pressable>
      {optional && value ? <ActionButton title="Use backend-selected date" onPress={() => onChange('')} /> : null}
      {open ? <ActionButton title="Done" onPress={() => setOpen(false)} /> : null}
    </View>
  );
}

function formatDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

const styles = StyleSheet.create({
  container: { gap: Spacing.one },
  field: { minHeight: 50, justifyContent: 'center', paddingHorizontal: Spacing.three, borderWidth: 1, borderRadius: 12 },
});
