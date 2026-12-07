import { Subscription } from "../src/domains/subscriptions/subscription.model";

describe("Subscription Mongoose schema defaults", () => {
  const baseSubscription = {
    userId: "507f1f77bcf86cd799439011",
    productId: "507f1f77bcf86cd799439012",
    quantity: 1,
    frequency: "daily",
    startDate: "2026-01-02",
  };

  it("does not add weekdays to a pending quantity-only change", () => {
    const subscription = new Subscription({
      ...baseSubscription,
      pendingChanges: [{ effectiveDate: "2026-01-03", changes: { quantity: 2 } }],
    });

    expect(subscription.toObject().pendingChanges[0].changes.weekdays).toBeUndefined();
  });

  it("preserves an explicitly supplied empty weekday array", () => {
    const subscription = new Subscription({
      ...baseSubscription,
      pendingChanges: [{ effectiveDate: "2026-01-03", changes: { frequency: "daily", weekdays: [] } }],
    });

    expect(subscription.toObject().pendingChanges[0].changes.weekdays).toEqual([]);
  });

  it("preserves explicitly supplied weekdays", () => {
    const subscription = new Subscription({
      ...baseSubscription,
      pendingChanges: [{ effectiveDate: "2026-01-03", changes: { frequency: "weekdays", weekdays: [1, 3, 5] } }],
    });

    expect(subscription.toObject().pendingChanges[0].changes.weekdays).toEqual([1, 3, 5]);
  });
});
