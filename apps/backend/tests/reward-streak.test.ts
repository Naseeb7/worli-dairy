import mongoose from "mongoose";
import { foldStreakOutcomes } from "../src/domains/rewards/reward.service";

describe("delivery streak folding", () => {
  it("counts successful delivery dates, preserves skips/pauses, ignores pending review and resets on failure", () => {
    const orderId = new mongoose.Types.ObjectId();
    const days = new Map([
      ["2026-08-01", { scheduled: true, delivered: true, notDelivered: false, walletIneligible: false, pendingReview: false, orderId }],
      ["2026-08-02", { scheduled: true, delivered: false, notDelivered: false, walletIneligible: false, pendingReview: false }], // skipped
      ["2026-08-03", { scheduled: true, delivered: false, notDelivered: false, walletIneligible: false, pendingReview: true }],
      ["2026-08-04", { scheduled: true, delivered: false, notDelivered: true, walletIneligible: false, pendingReview: false }],
      ["2026-08-05", { scheduled: true, delivered: true, notDelivered: false, walletIneligible: false, pendingReview: false, orderId }],
      ["2026-08-06", { scheduled: true, delivered: false, notDelivered: false, walletIneligible: true, pendingReview: false }],
      ["2026-08-07", { scheduled: true, delivered: true, notDelivered: false, walletIneligible: false, pendingReview: false, orderId }],
      ["2026-08-08", { scheduled: false, delivered: false, notDelivered: true, walletIneligible: false, pendingReview: false }], // no delivery scheduled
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
      return [date, { scheduled: true, delivered: true, notDelivered: false, walletIneligible: false, pendingReview: false, orderId }] as const;
    }));
    const folded = foldStreakOutcomes(days, [{ deliveryCount: 7, rewardType: "wallet_credit", valuePaise: 700, enabled: true }]);
    expect(folded.currentStreak).toBe(7);
    expect(folded.milestoneOrders.get(7)).toEqual({ orderId, deliveryDate: "2026-09-07" });
  });
});
