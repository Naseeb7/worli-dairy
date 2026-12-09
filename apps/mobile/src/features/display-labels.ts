const LABELS: Record<string, string> = {
  active: 'Active', cancelled: 'Cancelled', completed: 'Completed', delivered: 'Delivered', disabled: 'Disabled',
  draft: 'Draft', failed: 'Failed', failed_requires_admin_attention: 'Needs Admin attention', inactive: 'Inactive',
  not_delivered: 'Not delivered', open: 'Open', pending: 'Pending', pending_review: 'Pending review · unconfirmed',
  product_unavailable: 'Product unavailable', scheduled: 'Scheduled', skipped: 'Skipped', upcoming: 'Upcoming',
  wallet_ineligible: 'Wallet balance too low', accepted: 'Accepted', approved: 'Approved', rejected: 'Rejected',
  daily: 'Daily', alternate_days: 'Every other day', weekdays: 'Selected weekdays',
  awaiting_payment: 'Awaiting payment', reconciliation_required: 'Payment needs review', not_attempted: 'Not attempted',
  order_discount: 'Order discount', recharge_bonus: 'Recharge bonus', fixed_paise: 'Fixed amount', percentage: 'Percentage',
  all_customers: 'All customers', new_subscriber: 'New subscribers',
  customer_unavailable: 'Customer unavailable', gate_locked: 'Gate locked', address_not_found: 'Address not found',
  missed_delivery_window: 'Missed delivery window', delivery_debit: 'Delivery charge', order_charge: 'Order payment',
};

export function displayLabel(value: string): string {
  if (LABELS[value]) return LABELS[value];
  return value.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function displayPendingValue(field: string, value: unknown): string {
  if (field === 'frequency' && typeof value === 'string') return displayLabel(value);
  if (field === 'status' && typeof value === 'string') return displayLabel(value);
  if (field === 'weekdays' && Array.isArray(value)) {
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    return value.map((day) => typeof day === 'number' && days[day] ? days[day] : String(day)).join(', ');
  }
  if (field === 'pauseRanges' && Array.isArray(value)) {
    return value.map((range) => {
      if (!range || typeof range !== 'object') return String(range);
      const dates = range as Record<string, unknown>;
      return `${String(dates.startDate ?? '')} to ${String(dates.endDate ?? '')}`;
    }).join('; ');
  }
  if (Array.isArray(value)) return value.map((item) => String(item)).join(', ');
  if (value && typeof value === 'object') return JSON.stringify(value);
  return String(value);
}
