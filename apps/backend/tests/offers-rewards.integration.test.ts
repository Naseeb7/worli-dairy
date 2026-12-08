import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { env } from "../src/config/env";
import { OfferCustomerUsage } from "../src/domains/offers/offer-customer-usage.model";
import { OfferRedemption } from "../src/domains/offers/offer-redemption.model";
import { CustomerStreak } from "../src/domains/rewards/customer-streak.model";
import { RewardAward } from "../src/domains/rewards/reward-award.model";

const runIntegration = process.env.RUN_OFFERS_REWARDS_INTEGRATION_TESTS === "true";
const integrationDescribe = runIntegration ? describe : describe.skip;

integrationDescribe("Offers and rewards index integration", () => {
  beforeAll(async () => {
    await mongoose.connect(env.MONGODB_URI, { dbName: `worli_offers_rewards_${randomUUID().slice(0, 8)}` });
    await Promise.all([
      OfferRedemption.init(),
      OfferCustomerUsage.init(),
      CustomerStreak.init(),
      RewardAward.init(),
    ]);
  });

  afterEach(async () => {
    await Promise.all([
      OfferRedemption.deleteMany({}),
      OfferCustomerUsage.deleteMany({}),
      CustomerStreak.deleteMany({}),
      RewardAward.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  });

  function redemption(input: {
    userId?: mongoose.Types.ObjectId;
    offerId?: mongoose.Types.ObjectId;
    transactionId?: mongoose.Types.ObjectId;
    audience?: "all_customers" | "new_subscriber";
  } = {}) {
    const audience = input.audience ?? "all_customers";
    return {
      offerId: input.offerId ?? new mongoose.Types.ObjectId(),
      userId: input.userId ?? new mongoose.Types.ObjectId(),
      transactionType: "order" as const,
      transactionId: input.transactionId ?? new mongoose.Types.ObjectId(),
      ...(audience === "new_subscriber" ? { eligibilityKey: "new_subscriber" as const } : {}),
      snapshot: {
        name: "Integration offer",
        type: "order_discount" as const,
        valueType: "fixed_paise" as const,
        value: 500,
        eligibilityAudience: audience,
        startsAt: new Date("2026-01-01T00:00:00.000Z"),
        endsAt: new Date("2027-01-01T00:00:00.000Z"),
        perCustomerUsageLimit: 2,
        appliedAmountPaise: 500,
      },
    };
  }

  it("rejects duplicate transaction redemptions", async () => {
    const transactionId = new mongoose.Types.ObjectId();
    await OfferRedemption.create(redemption({ transactionId }));
    await expect(OfferRedemption.create(redemption({ transactionId })))
      .rejects.toMatchObject({ code: 11000 });
  });

  it("allows only one new-subscriber redemption per customer across different offers", async () => {
    const userId = new mongoose.Types.ObjectId();
    await OfferRedemption.create(redemption({ userId, audience: "new_subscriber" }));
    await expect(OfferRedemption.create(redemption({ userId, audience: "new_subscriber" })))
      .rejects.toMatchObject({ code: 11000 });
  });

  it("allows ordinary redemptions for the same customer", async () => {
    const userId = new mongoose.Types.ObjectId();
    await OfferRedemption.create(redemption({ userId, audience: "all_customers" }));
    await expect(OfferRedemption.create(redemption({ userId, audience: "all_customers" }))).resolves.toBeDefined();
  });

  it("rejects duplicate customer usage records for one offer", async () => {
    const offerId = new mongoose.Types.ObjectId();
    const userId = new mongoose.Types.ObjectId();
    await OfferCustomerUsage.create({ offerId, userId, usageCount: 1 });
    await expect(OfferCustomerUsage.create({ offerId, userId, usageCount: 1 }))
      .rejects.toMatchObject({ code: 11000 });
  });

  it("rejects duplicate customer streak records", async () => {
    const userId = new mongoose.Types.ObjectId();
    await CustomerStreak.create({ userId, currentStreak: 1 });
    await expect(CustomerStreak.create({ userId, currentStreak: 1 }))
      .rejects.toMatchObject({ code: 11000 });
  });

  it("rejects duplicate customer milestone awards", async () => {
    const award = {
      userId: new mongoose.Types.ObjectId(),
      milestoneDays: 7,
      sourceOrderId: new mongoose.Types.ObjectId(),
      deliveryDate: "2026-06-10",
      configurationRevision: 1,
      rewardType: "wallet_credit",
      rewardValuePaise: 1000,
      walletTransactionId: new mongoose.Types.ObjectId(),
    };
    await RewardAward.create(award);
    await expect(RewardAward.create({ ...award, sourceOrderId: new mongoose.Types.ObjectId() }))
      .rejects.toMatchObject({ code: 11000 });
  });
});
