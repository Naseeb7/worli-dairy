import type { SubscriptionFrequency } from './types';

const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

export function formatRupees(amountPaise: number): string {
  return currency.format(amountPaise / 100);
}

export function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export const FREQUENCY_LABELS: Record<SubscriptionFrequency, string> = {
  daily: 'Daily',
  alternate_days: 'Alternate days',
  weekdays: 'Selected weekdays',
};

export const WEEKDAY_LABELS = [
  { day: 1, label: 'Mon' },
  { day: 2, label: 'Tue' },
  { day: 3, label: 'Wed' },
  { day: 4, label: 'Thu' },
  { day: 5, label: 'Fri' },
  { day: 6, label: 'Sat' },
  { day: 7, label: 'Sun' },
] as const;
