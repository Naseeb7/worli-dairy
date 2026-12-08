import mongoose from "mongoose";
import { CustomerStreak } from "../src/domains/rewards/customer-streak.model";
import { RewardAward } from "../src/domains/rewards/reward-award.model";
import { RewardConfiguration } from "../src/domains/rewards/reward-configuration.model";

describe("reward model foundations", () => {
  it("allows disabled milestones without invented reward values and rejects enabled milestones without a value", async () => {
    const disabled = new RewardConfiguration({
      _id: "default",
      revision: 1,
      milestones: [{ deliveryCount: 7, rewardType: "wallet_credit", enabled: false }],
    });
    await expect(disabled.validate()).resolves.toBeUndefined();

    for (const valuePaise of [undefined, 0, -10, 1.5]) {
      const enabled = new RewardConfiguration({
        _id: "default",
        revision: 2,
        milestones: [{ deliveryCount: 7, rewardType: "wallet_credit", enabled: true, ...(valuePaise === undefined ? {} : { valuePaise }) }],
      });
      await expect(enabled.validate()).rejects.toBeDefined();
    }
  });

  it("restricts configuration to the default singleton ID", async () => {
    const invalid = new RewardConfiguration({ _id: "customer-config", milestones: [] });
    await expect(invalid.validate()).rejects.toMatchObject({ errors: { _id: expect.anything() } });
  });

  it("rejects duplicate milestone counts and duplicate customer milestones", async () => {
    const configuration = new RewardConfiguration({
      _id: "default",
      milestones: [
        { deliveryCount: 7, rewardType: "wallet_credit", enabled: false },
        { deliveryCount: 7, rewardType: "wallet_credit", enabled: false },
      ],
    });
    await expect(configuration.validate()).rejects.toMatchObject({ errors: { milestones: expect.anything() } });
    expect(RewardAward.schema.indexes()).toContainEqual([
      { userId: 1, milestoneDays: 1 }, { unique: true },
    ]);
  });

  it("stores last successful and last processed scheduled dates separately", async () => {
    const userId = new mongoose.Types.ObjectId();
    const streak = new CustomerStreak({
      userId,
      currentStreak: 3,
      lastSuccessfulDeliveryDate: "2026-06-10",
      lastProcessedScheduledDeliveryDate: "2026-06-11",
    });
    await expect(streak.validate()).resolves.toBeUndefined();
    expect(streak.toObject()).toMatchObject({
      lastSuccessfulDeliveryDate: "2026-06-10",
      lastProcessedScheduledDeliveryDate: "2026-06-11",
    });
    expect(CustomerStreak.schema.indexes()).toContainEqual([{ userId: 1 }, { unique: true }]);
  });

  it("rejects invalid business-date formats and impossible dates", async () => {
    const streak = new CustomerStreak({
      userId: new mongoose.Types.ObjectId(),
      lastSuccessfulDeliveryDate: "2026-6-10",
    });
    await expect(streak.validate()).rejects.toMatchObject({ errors: { lastSuccessfulDeliveryDate: expect.anything() } });

    const award = new RewardAward({
      userId: new mongoose.Types.ObjectId(),
      milestoneDays: 7,
      sourceOrderId: new mongoose.Types.ObjectId(),
      deliveryDate: "2026-02-30",
      configurationRevision: 1,
      rewardType: "wallet_credit",
      rewardValuePaise: 1000,
      walletTransactionId: new mongoose.Types.ObjectId(),
    });
    await expect(award.validate()).rejects.toMatchObject({ errors: { deliveryDate: expect.anything() } });
  });

  it("requires an immutable positive reward snapshot and unique customer milestone", async () => {
    const award = new RewardAward({
      userId: new mongoose.Types.ObjectId(),
      milestoneDays: 7,
      sourceOrderId: new mongoose.Types.ObjectId(),
      deliveryDate: "2026-06-10",
      configurationRevision: 1,
      rewardType: "wallet_credit",
      rewardValuePaise: 1000,
      walletTransactionId: new mongoose.Types.ObjectId(),
    });
    await expect(award.validate()).resolves.toBeUndefined();
    expect(RewardAward.schema.path("rewardValuePaise").options.immutable).toBe(true);
  });
});
