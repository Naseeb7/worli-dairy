import { resolveSubscriptionForDate, subscriptionConfigurationAt } from "../src/domains/subscriptions/subscription-schedule";

const subscription = (overrides: Record<string, unknown> = {}) => ({
  productId: "product-a",
  quantity: 1,
  frequency: "daily",
  weekdays: undefined,
  startDate: "2026-01-01",
  status: "active",
  pauseRanges: [],
  skippedDates: [],
  pendingChanges: [],
  ...overrides,
}) as never;

describe("subscription date resolution", () => {
  it("schedules daily subscriptions from their start date", () => {
    expect(resolveSubscriptionForDate(subscription(), "2025-12-31")).toMatchObject({ scheduled: false, skipReason: "not_started" });
    expect(resolveSubscriptionForDate(subscription(), "2026-01-01")).toMatchObject({ scheduled: true });
    expect(resolveSubscriptionForDate(subscription(), "2026-01-02")).toMatchObject({ scheduled: true });
  });

  it("keeps alternate-day cadence anchored to the original start date", () => {
    const source = subscription({ frequency: "alternate_days", pauseRanges: [{ startDate: "2026-01-03", endDate: "2026-01-03" }] });
    expect(resolveSubscriptionForDate(source, "2026-01-01")).toMatchObject({ scheduled: true });
    expect(resolveSubscriptionForDate(source, "2026-01-02")).toMatchObject({ scheduled: false, skipReason: "not_scheduled" });
    expect(resolveSubscriptionForDate(source, "2026-01-03")).toMatchObject({ scheduled: false, skipReason: "paused" });
    expect(resolveSubscriptionForDate(source, "2026-01-05")).toMatchObject({ scheduled: true });
  });

  it("uses ISO weekdays where Monday is 1 and Sunday is 7", () => {
    const source = subscription({ frequency: "weekdays", weekdays: [1, 7] });
    expect(resolveSubscriptionForDate(source, "2026-01-05")).toMatchObject({ scheduled: true });
    expect(resolveSubscriptionForDate(source, "2026-01-06")).toMatchObject({ scheduled: false, skipReason: "not_scheduled" });
    expect(resolveSubscriptionForDate(source, "2026-01-04")).toMatchObject({ scheduled: true });
  });

  it("treats both pause endpoints as inclusive and skipped dates as individual exceptions", () => {
    const source = subscription({
      pauseRanges: [{ startDate: "2026-01-03", endDate: "2026-01-05" }],
      skippedDates: ["2026-01-07"],
    });
    for (const date of ["2026-01-03", "2026-01-04", "2026-01-05"]) {
      expect(resolveSubscriptionForDate(source, date)).toMatchObject({ scheduled: false, skipReason: "paused" });
    }
    expect(resolveSubscriptionForDate(source, "2026-01-07")).toMatchObject({ scheduled: false, skipReason: "skipped_date" });
    expect(resolveSubscriptionForDate(source, "2026-01-08")).toMatchObject({ scheduled: true });
  });

  it("folds pending changes by effective date and preserves same-date field precedence", () => {
    const source = subscription({ pendingChanges: [
      { effectiveDate: "2026-01-05", changes: { quantity: 5 } },
      { effectiveDate: "2026-01-03", changes: { frequency: "weekdays", weekdays: [1, 3] } },
      { effectiveDate: "2026-01-03", changes: { quantity: 4 } },
      { effectiveDate: "2026-01-03", changes: { weekdays: [] } },
    ] });

    expect(subscriptionConfigurationAt(source, "2026-01-02")).toMatchObject({ quantity: 1, frequency: "daily" });
    expect(subscriptionConfigurationAt(source, "2026-01-03")).toMatchObject({ quantity: 4, frequency: "weekdays", weekdays: [] });
    expect(subscriptionConfigurationAt(source, "2026-01-05")).toMatchObject({ quantity: 5, frequency: "weekdays", weekdays: [] });
    expect(resolveSubscriptionForDate(source, "2026-01-05")).toMatchObject({ scheduled: false, skipReason: "not_scheduled" });
  });

  it("gives pending cancellation precedence over configuration changes on that date", () => {
    const source = subscription({ pendingChanges: [
      { effectiveDate: "2026-01-03", changes: { status: "cancelled" } },
      { effectiveDate: "2026-01-03", changes: { frequency: "daily", quantity: 8 } },
    ] });
    expect(resolveSubscriptionForDate(source, "2026-01-02")).toMatchObject({ scheduled: true });
    expect(resolveSubscriptionForDate(source, "2026-01-03")).toMatchObject({ scheduled: false, skipReason: "cancelled" });
    expect(resolveSubscriptionForDate(source, "2026-01-04")).toMatchObject({ scheduled: false, skipReason: "cancelled" });
  });

  it("preserves inactive and product-unavailable subscription statuses", () => {
    expect(resolveSubscriptionForDate(subscription({ status: "cancelled" }), "2026-01-02"))
      .toMatchObject({ scheduled: false, skipReason: "cancelled" });
    expect(resolveSubscriptionForDate(subscription({ status: "product_unavailable" }), "2026-01-02"))
      .toMatchObject({ scheduled: false, skipReason: "product_unavailable" });
  });

  it("rejects malformed business dates", () => {
    expect(() => resolveSubscriptionForDate(subscription(), "2026-02-30")).toThrow(RangeError);
    expect(() => resolveSubscriptionForDate(subscription(), "2026-1-01")).toThrow(RangeError);
  });
});
