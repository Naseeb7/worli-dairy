import DateTimePicker from '@expo/ui/community/datetime-picker';
import { useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { ActionButton } from './action-button';
import { Text } from './text';

type BusinessDateTime = { date: string; time: string };

export function businessDateTimeParts(value: string, timeZone: string): BusinessDateTime | null {
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(instant);
  const values = Object.fromEntries(parts.map(({ type, value: partValue }) => [type, partValue]));
  return { date: `${values.year}-${values.month}-${values.day}`, time: `${values.hour}:${values.minute}` };
}

export function businessDateTimeToIso(date: string, time: string, timeZone: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!match || !timeMatch) throw new RangeError('Choose a valid business date and time.');
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText), month = Number(monthText), day = Number(dayText);
  const hour = Number(timeMatch[1]), minute = Number(timeMatch[2]);
  const requestedAsUtc = Date.UTC(year, month - 1, day, hour, minute);
  const validDate = new Date(requestedAsUtc);
  if (validDate.getUTCFullYear() !== year || validDate.getUTCMonth() !== month - 1 || validDate.getUTCDate() !== day) {
    throw new RangeError('Choose a valid business date and time.');
  }
  let candidate = requestedAsUtc;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const local = businessDateTimeParts(new Date(candidate).toISOString(), timeZone);
    if (!local) break;
    const representedAsUtc = Date.parse(`${local.date}T${local.time}:00.000Z`);
    const adjustment = requestedAsUtc - representedAsUtc;
    candidate += adjustment;
    if (adjustment === 0) return new Date(candidate).toISOString();
  }
  throw new RangeError('That time cannot be represented in the configured business timezone.');
}

export function BusinessDateTimeField({ label, value, timeZone, minimumDate, onChange }: {
  label: string;
  value: string;
  timeZone: string;
  minimumDate?: string;
  onChange: (value: string) => void;
}) {
  const theme = useTheme();
  const [visible, setVisible] = useState(false);
  const [stage, setStage] = useState<'date' | 'time'>('date');
  const [selectedDate, setSelectedDate] = useState('');
  const [selectedTime, setSelectedTime] = useState('');
  const current = businessDateTimeParts(value, timeZone);
  const now = businessDateTimeParts(new Date().toISOString(), timeZone)!;
  const initial = current ?? now;
  const minimum = minimumDate ? parseBusinessDate(minimumDate) : undefined;
  const pickerDate = (date: string, time: string) => {
    const [year, month, day] = date.split('-').map(Number);
    const [hour, minute] = time.split(':').map(Number);
    return new Date(year, month - 1, day, hour, minute);
  };
  const displayValue = current ? `${current.date} ${current.time} · ${timeZone}` : `Choose date and time · ${timeZone}`;
  const commit = (date = selectedDate || initial.date, time = selectedTime || initial.time) => {
    try {
      onChange(businessDateTimeToIso(date, time, timeZone));
      setVisible(false);
      setStage('date');
    } catch {
      // Invalid or unrepresentable local times are not saved.
    }
  };
  const select = (_event: unknown, picked?: Date) => {
    if (!picked) return;
    if (stage === 'date') {
      const date = localDate(picked);
      if (minimumDate && date < minimumDate) return;
      setSelectedDate(date);
      if (Platform.OS === 'android') setStage('time');
    } else {
      const time = `${String(picked.getHours()).padStart(2, '0')}:${String(picked.getMinutes()).padStart(2, '0')}`;
      setSelectedTime(time);
      if (Platform.OS === 'android') commit(selectedDate || initial.date, time);
    }
  };
  const open = () => {
    setSelectedDate(initial.date);
    setSelectedTime(initial.time);
    setStage('date');
    setVisible(true);
  };
  const close = () => { setVisible(false); setStage('date'); };

  return <View style={styles.container}>
    <Text>{label}</Text>
    {Platform.OS === 'web' ? (
      <TextInput
        accessibilityLabel={label}
        value={current ? `${current.date}T${current.time}` : ''}
        onChangeText={(value) => {
          const [date, time] = value.split('T');
          if (!minimumDate || date >= minimumDate) {
            try { onChange(businessDateTimeToIso(date, time, timeZone)); } catch { /* Wait for a complete valid value. */ }
          }
        }}
        placeholder="Choose date and time"
        style={[styles.field, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]}
        {...({ type: 'datetime-local', min: minimumDate ? `${minimumDate}T00:00` : undefined } as object)}
      />
    ) : (
      <Pressable accessibilityRole="button" onPress={open} style={[styles.field, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <Text style={{ color: current ? theme.text : theme.textSecondary }}>{displayValue}</Text>
      </Pressable>
    )}
    {Platform.OS === 'android' && visible ? <DateTimePicker
      mode={stage}
      presentation="dialog"
      value={pickerDate(stage === 'time' ? selectedDate : initial.date, initial.time)}
      is24Hour
      {...(stage === 'date' && minimum ? { minimumDate: minimum } : {})}
      onValueChange={select}
      onDismiss={close}
    /> : null}
    {Platform.OS === 'ios' ? <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <View style={[styles.scrim, { backgroundColor: theme.scrim }]}>
        <View style={[styles.sheet, { backgroundColor: theme.backgroundElement }]}>
          <Text variant="heading">{stage === 'date' ? `Choose ${label.toLowerCase()} date` : `Choose ${label.toLowerCase()} time`}</Text>
          <DateTimePicker
            mode={stage}
            display="inline"
            presentation="inline"
            value={pickerDate(stage === 'time' ? selectedDate : initial.date, initial.time)}
            is24Hour
            {...(stage === 'date' && minimum ? { minimumDate: minimum } : {})}
            onValueChange={select}
            onDismiss={close}
          />
          {stage === 'date' ? <ActionButton title="Choose time" onPress={() => setStage('time')} /> : <ActionButton title="Done" onPress={() => commit()} />}
          <ActionButton title="Cancel" onPress={close} />
        </View>
      </View>
    </Modal> : null}
  </View>;
}

function parseBusinessDate(value: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return undefined;
  const [, y, m, d] = match;
  return new Date(Number(y), Number(m) - 1, Number(d));
}

function localDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

const styles = StyleSheet.create({
  container: { gap: Spacing.one },
  field: { minHeight: 50, justifyContent: 'center', paddingHorizontal: Spacing.three, borderWidth: 1, borderRadius: 12 },
  scrim: { flex: 1, justifyContent: 'flex-end' },
  sheet: { padding: Spacing.four, gap: Spacing.three, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
});
