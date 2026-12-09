import mongoose from "mongoose";
import { applyGenerationSkipReason, foldStreakOutcomes, type StreakDayOutcome } from "../src/domains/rewards/reward.service";

describe("delivery streak folding", () => {
  it("counts successful delivery dates, preserves skips/pauses, ignores pending review and resets on failure", () => {
    const orderId = new mongoose.Types.ObjectId();
    const days = new Map([
      ["2026-08-01", { scheduled: true, delivered: true, notDelivered: false, failedScheduledDelivery: false, pendingReview: false, orderId }],
      ["2026-08-02", { scheduled: true, delivered: false, notDelivered: false, failedScheduledDelivery: false, pendingReview: false }], // skipped
      ["2026-08-03", { scheduled: true, delivered: false, notDelivered: false, failedScheduledDelivery: false, pendingReview: true }],
      ["2026-08-04", { scheduled: true, delivered: false, notDelivered: true, failedScheduledDelivery: false, pendingReview: false }],
      ["2026-08-05", { scheduled: true, delivered: true, notDelivered: false, failedScheduledDelivery: false, pendingReview: false, orderId }],
      ["2026-08-06", { scheduled: true, delivered: false, notDelivered: false, failedScheduledDelivery: true, pendingReview: false }],
      ["2026-08-07", { scheduled: true, delivered: true, notDelivered: false, failedScheduledDelivery: false, pendingReview: false, orderId }],
      ["2026-08-08", { scheduled: false, delivered: false, notDelivered: true, failedScheduledDelivery: false, pendingReview: false }], // no delivery scheduled
    ]);
    const folded = foldStreakOutcomes(days, [{ deliveryCount: 7, rewardType: "wallet_credit", valuePaise: 700, enabled: true }]);
    expect(folded).toMatchObject({
      currentStreak: 1,
      lastSuccessfulDeliveryDate: "2026-08-07",
      lastProcessedScheduledDeliveryDate: "2026-08-07",
    });
    expect(folded.milestoneOrders.size).toBe(0);
  });

  it("crosses a milestone on a business delivery date and counts one date once", () => {
    const orderId = new mongoose.Types.ObjectId();
    const days = new Map(Array.from({ length: 7 }, (_, index) => {
      const date = `2026-09-${String(index + 1).padStart(2, "0")}`;
      return [date, { scheduled: true, delivered: true, notDelivered: false, failedScheduledDelivery: false, pendingReview: false, orderId }] as const;
    }));
    const folded = foldStreakOutcomes(days, [{ deliveryCount: 7, rewardType: "wallet_credit", valuePaise: 700, enabled: true }]);
    expect(folded.currentStreak).toBe(7);
    expect(folded.milestoneOrders.get(7)).toEqual({ orderId, deliveryDate: "2026-09-07" });
  });

  it("defines the effect of every supported generation skip reason", () => {
    const failures = ["product_unavailable", "wallet_ineligible"] as const;
    for (const reason of failures) {
      const day: StreakDayOutcome = { scheduled: false, delivered: false, notDelivered: false, failedScheduledDelivery: false, pendingReview: false };
      applyGenerationSkipReason(day, reason);
      expect(day).toMatchObject({ scheduled: true, failedScheduledDelivery: true });
    }

    for (const reason of ["paused", "skipped_date"] as const) {
      const day: StreakDayOutcome = { scheduled: false, delivered: false, notDelivered: false, failedScheduledDelivery: false, pendingReview: false };
      applyGenerationSkipReason(day, reason);
      expect(day).toMatchObject({ scheduled: true, failedScheduledDelivery: false });
    }

    for (const reason of ["subscription_inactive", "not_started", "cancelled", "not_scheduled"] as const) {
      const day: StreakDayOutcome = { scheduled: false, delivered: false, notDelivered: false, failedScheduledDelivery: false, pendingReview: false };
      applyGenerationSkipReason(day, reason);
      expect(day).toMatchObject({ scheduled: false, failedScheduledDelivery: false });
    }
    const unknown = { scheduled: false, delivered: false, notDelivered: false, failedScheduledDelivery: false, pendingReview: false };
    applyGenerationSkipReason(unknown);
    expect(unknown.scheduled).toBe(false);
  });
});
