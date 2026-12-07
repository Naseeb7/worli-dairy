import { subscriptionFrequencies, type SubscriptionRecord } from "./subscription.model";

export type SubscriptionPendingChange = {
  effectiveDate: string;
  changes: {
    productId?: unknown;
    quantity?: number;
    frequency?: (typeof subscriptionFrequencies)[number];
    weekdays?: number[];
    status?: string;
  };
};

export type SubscriptionScheduleSource = Pick<SubscriptionRecord,
  "productId" | "quantity" | "frequency" | "weekdays" | "startDate" | "status" | "pauseRanges" | "skippedDates" | "pendingChanges"
>;

export type SubscriptionConfiguration = {
  productId: unknown;
  quantity: number;
  frequency: (typeof subscriptionFrequencies)[number];
  weekdays?: number[] | null;
};

export type SubscriptionSkipReason =
  | "subscription_inactive"
  | "product_unavailable"
  | "not_started"
  | "cancelled"
  | "not_scheduled"
  | "paused"
  | "skipped_date";

export type SubscriptionDateResolution = {
  configuration: SubscriptionConfiguration;
  scheduled: boolean;
  skipReason?: SubscriptionSkipReason;
};

export function pendingChangesInDateOrder(changes: readonly SubscriptionPendingChange[] = []): SubscriptionPendingChange[] {
  return [...changes].sort((left, right) => left.effectiveDate.localeCompare(right.effectiveDate));
}

export function subscriptionConfigurationAt(subscription: SubscriptionScheduleSource, date: string): SubscriptionConfiguration {
  const configuration: SubscriptionConfiguration = {
    productId: subscription.productId,
    quantity: subscription.quantity,
    frequency: subscription.frequency,
    weekdays: subscription.weekdays,
  };

  for (const pending of pendingChangesInDateOrder(subscription.pendingChanges as unknown as SubscriptionPendingChange[])) {
    if (pending.effectiveDate > date) break;
    if (pending.changes.status !== "cancelled") Object.assign(configuration, pending.changes);
  }

  return configuration;
}

function businessDateMilliseconds(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RangeError("Business date must use YYYY-MM-DD format");
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new RangeError("Business date is invalid");
  }
  return parsed.getTime();
}

function isoWeekday(date: string): number {
  const weekday = new Date(businessDateMilliseconds(date)).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

export function resolveSubscriptionForDate(subscription: SubscriptionScheduleSource, date: string): SubscriptionDateResolution {
  const targetMilliseconds = businessDateMilliseconds(date);
  const startMilliseconds = businessDateMilliseconds(subscription.startDate);
  const configuration = subscriptionConfigurationAt(subscription, date);

  if (subscription.status === "cancelled") return { configuration, scheduled: false, skipReason: "cancelled" };
  if (subscription.status === "product_unavailable") return { configuration, scheduled: false, skipReason: "product_unavailable" };
  if (subscription.status !== "active") return { configuration, scheduled: false, skipReason: "subscription_inactive" };
  if (pendingChangesInDateOrder(subscription.pendingChanges as unknown as SubscriptionPendingChange[])
    .some(({ effectiveDate, changes }) => effectiveDate <= date && changes.status === "cancelled")) {
    return { configuration, scheduled: false, skipReason: "cancelled" };
  }
  if (targetMilliseconds < startMilliseconds) return { configuration, scheduled: false, skipReason: "not_started" };

  let occursByFrequency = false;
  if (configuration.frequency === "daily") {
    occursByFrequency = true;
  } else if (configuration.frequency === "alternate_days") {
    const daysSinceStart = (targetMilliseconds - startMilliseconds) / 86_400_000;
    occursByFrequency = daysSinceStart % 2 === 0;
  } else if (configuration.frequency === "weekdays") {
    occursByFrequency = configuration.weekdays?.includes(isoWeekday(date)) ?? false;
  } else {
    throw new RangeError("Subscription has an unsupported frequency");
  }

  if (!occursByFrequency) return { configuration, scheduled: false, skipReason: "not_scheduled" };
  if (subscription.pauseRanges.some(({ startDate, endDate }) => startDate <= date && date <= endDate)) {
    return { configuration, scheduled: false, skipReason: "paused" };
  }
  if (subscription.skippedDates.includes(date)) return { configuration, scheduled: false, skipReason: "skipped_date" };

  return { configuration, scheduled: true };
}
