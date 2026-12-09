import DateTimePicker from '@expo/ui/community/datetime-picker';
import { useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { ActionButton } from './action-button';
import { Text } from './text';

export function BusinessTimeField({ label, value, onChange }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const theme = useTheme();
  const [visible, setVisible] = useState(false);
  const initial = timeDate(value);
  const select = (_event: unknown, picked?: Date) => {
    if (!picked) return;
    onChange(`${String(picked.getHours()).padStart(2, '0')}:${String(picked.getMinutes()).padStart(2, '0')}`);
    if (Platform.OS === 'android') setVisible(false);
  };

  return <View style={styles.field}>
    <Text>{label}</Text>
    {Platform.OS === 'web' ? <TextInput
      accessibilityLabel={label}
      value={value}
      onChangeText={onChange}
      placeholder="HH:mm"
      style={[styles.control, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]}
      {...({ type: 'time' } as object)}
    /> : <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${value}`} onPress={() => setVisible(true)} style={[styles.control, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
      <Text>{value}</Text>
    </Pressable>}
    {Platform.OS === 'android' && visible ? <DateTimePicker mode="time" presentation="dialog" value={initial} is24Hour onValueChange={select} onDismiss={() => setVisible(false)} /> : null}
    {Platform.OS === 'ios' && visible ? <Modal transparent animationType="slide" onRequestClose={() => setVisible(false)}>
      <View style={[styles.scrim, { backgroundColor: theme.scrim }]}>
        <View style={[styles.sheet, { backgroundColor: theme.backgroundElement }]}>
          <Text variant="heading">Choose {label.toLowerCase()}</Text>
          <DateTimePicker mode="time" display="inline" presentation="inline" value={initial} is24Hour onValueChange={select} />
          <ActionButton title="Done" onPress={() => setVisible(false)} />
        </View>
      </View>
    </Modal> : null}
  </View>;
}

function timeDate(value: string): Date {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return new Date(2000, 0, 1, match ? Number(match[1]) : 0, match ? Number(match[2]) : 0);
}

const styles = StyleSheet.create({
  field: { gap: Spacing.one },
  control: { minHeight: 50, justifyContent: 'center', paddingHorizontal: Spacing.three, borderWidth: 1, borderRadius: 12 },
  scrim: { flex: 1, justifyContent: 'flex-end' },
  sheet: { padding: Spacing.four, gap: Spacing.three, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
});
