import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { env } from "../src/config/env";
import { User } from "../src/domains/users/user.model";
import { Subscription } from "../src/domains/subscriptions/subscription.model";
import { Order } from "../src/domains/orders/order.model";
import { Offer } from "../src/domains/offers/offer.model";
import { OfferCustomerUsage } from "../src/domains/offers/offer-customer-usage.model";
import { OfferRedemption } from "../src/domains/offers/offer-redemption.model";
import { CustomerStreak } from "../src/domains/rewards/customer-streak.model";
import { RewardAward } from "../src/domains/rewards/reward-award.model";
import { RewardConfiguration } from "../src/domains/rewards/reward-configuration.model";
import { OrderGenerationItem, OrderGenerationRun } from "../src/domains/orders/order-generation.model";
import { Wallet, WalletTransaction } from "../src/domains/wallet/wallet.model";
import { getCustomerOfferUsage, getOfferUsageReport, listEligibleConsumerOffers, recordOfferRedemption, updateOffer } from "../src/domains/offers/offer.service";
import { getConsumerRewardSummary, reconcileCustomerStreak } from "../src/domains/rewards/reward.service";

const runIntegration = process.env.RUN_OFFERS_REWARDS_INTEGRATION_TESTS === "true";
const integrationDescribe = runIntegration ? describe : describe.skip;

integrationDescribe("Offers and rewards index integration", () => {
  let consumerSequence = 0;

  beforeAll(async () => {
    await mongoose.connect(env.MONGODB_URI, {
      dbName: `worli_offers_rewards_${randomUUID().slice(0, 8)}`,
      serverSelectionTimeoutMS: 10_000,
    });
    await Promise.all([
      User.init(),
      Subscription.init(),
      Order.init(),
      Offer.init(),
      OfferRedemption.init(),
      OfferCustomerUsage.init(),
      CustomerStreak.init(),
      RewardAward.init(),
      RewardConfiguration.init(),
      OrderGenerationRun.init(),
      OrderGenerationItem.init(),
      Wallet.init(),
      WalletTransaction.init(),
    ]);
  }, 30_000);

  afterEach(async () => {
    if (mongoose.connection.readyState !== 1) return;
    await Promise.all([
      Offer.deleteMany({}),
      OfferRedemption.deleteMany({}),
      OfferCustomerUsage.deleteMany({}),
      CustomerStreak.deleteMany({}),
      RewardAward.deleteMany({}),
      RewardConfiguration.deleteMany({}),
      WalletTransaction.deleteMany({}),
      Wallet.deleteMany({}),
      OrderGenerationItem.deleteMany({}),
      OrderGenerationRun.deleteMany({}),
      Order.deleteMany({}),
      Subscription.deleteMany({}),
      User.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
    }
    await mongoose.disconnect();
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
        transactionAmountPaise: 1000,
        appliedAmountPaise: 500,
      },
    };
  }

  async function createConsumer() {
    const user = await User.create({
      name: "Offer Integration Consumer",
      phone: String(9000000000 + ++consumerSequence),
      role: "consumer",
      isActive: true,
    });
    return user;
  }

  async function createOffer(input: Record<string, unknown> = {}) {
    const actorId = new mongoose.Types.ObjectId();
    const now = new Date();
    return Offer.create({
      name: "Offer Integration",
      type: "order_discount",
      status: "active",
      valueType: "fixed_paise",
      value: 500,
      eligibilityAudience: "all_customers",
      startsAt: new Date(now.getTime() - 60_000),
      endsAt: new Date(now.getTime() + 60 * 60_000),
      perCustomerUsageLimit: 2,
      createdBy: actorId,
      updatedBy: actorId,
      ...input,
    });
  }

  async function inTransaction<T>(operation: (session: mongoose.ClientSession) => Promise<T>): Promise<T> {
    const session = await mongoose.startSession();
    try {
      let result: T | undefined;
      let completed = false;
      await session.withTransaction(async () => { result = await operation(session); completed = true; });
      if (!completed) throw new Error("Integration transaction did not complete");
      return result as T;
    } finally {
      await session.endSession();
    }
  }

  function redemptionInput(offerId: mongoose.Types.ObjectId, userId: mongoose.Types.ObjectId, transactionId = new mongoose.Types.ObjectId()) {
    return {
      offerId: String(offerId),
      userId: String(userId),
      transactionType: "order" as const,
      transactionId,
      transactionAmountPaise: 1000,
      appliedAmountPaise: 500,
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

  it("records redemptions transactionally and replays the original snapshot before current eligibility checks", async () => {
    const consumer = await createConsumer();
    const offer = await createOffer();
    const input = redemptionInput(offer._id, consumer._id);
    const first = await inTransaction((session) => recordOfferRedemption(input, session));
    await Offer.updateOne({ _id: offer._id }, { $set: { status: "disabled", endsAt: new Date(Date.now() - 1_000) } });

    const replay = await inTransaction((session) => recordOfferRedemption(input, session));
    expect(first.replayed).toBe(false);
    expect(replay.replayed).toBe(true);
    expect(replay.redemption.snapshot.appliedAmountPaise).toBe(500);
    await expect(inTransaction((session) => recordOfferRedemption({ ...input, transactionAmountPaise: 1001 }, session)))
      .rejects.toMatchObject({ statusCode: 409, code: "OFFER_REDEMPTION_CONFLICT" });
    await expect(inTransaction((session) => recordOfferRedemption({ ...input, appliedAmountPaise: 499 }, session)))
      .rejects.toMatchObject({ statusCode: 409, code: "OFFER_REDEMPTION_CONFLICT" });
    expect(await OfferCustomerUsage.findOne({ offerId: offer._id, userId: consumer._id }).lean()).toMatchObject({ usageCount: 1 });
  });

  it("rolls back the usage increment when redemption creation fails inside the transaction", async () => {
    const consumer = await createConsumer();
    const offer = await createOffer();
    const input = redemptionInput(offer._id, consumer._id);
    const createFailure = new Error("forced redemption persistence failure");
    const createSpy = jest.spyOn(OfferRedemption, "create").mockRejectedValueOnce(createFailure);

    try {
      await expect(inTransaction((session) => recordOfferRedemption(input, session))).rejects.toBe(createFailure);
      expect(createSpy).toHaveBeenCalledTimes(1);
    } finally {
      createSpy.mockRestore();
    }

    expect(await OfferCustomerUsage.findOne({ offerId: offer._id, userId: consumer._id }).lean()).toBeNull();
    expect(await OfferRedemption.countDocuments({ offerId: offer._id, userId: consumer._id })).toBe(0);
  });

  it("rejects a transaction replay with different offer or customer details", async () => {
    const consumer = await createConsumer();
    const otherConsumer = await createConsumer();
    const offer = await createOffer();
    const otherOffer = await createOffer();
    const input = redemptionInput(offer._id, consumer._id);
    await inTransaction((session) => recordOfferRedemption(input, session));

    await expect(inTransaction((session) => recordOfferRedemption({ ...input, offerId: String(otherOffer._id) }, session)))
      .rejects.toMatchObject({ statusCode: 409, code: "OFFER_REDEMPTION_CONFLICT" });
    await expect(inTransaction((session) => recordOfferRedemption({ ...input, userId: String(otherConsumer._id) }, session)))
      .rejects.toMatchObject({ statusCode: 409, code: "OFFER_REDEMPTION_CONFLICT" });
  });

  it("does not exceed a per-customer usage limit under concurrent transactions", async () => {
    const consumer = await createConsumer();
    const offer = await createOffer({ perCustomerUsageLimit: 1 });
    const attempt = (transactionId: mongoose.Types.ObjectId) => inTransaction((session) =>
      recordOfferRedemption(redemptionInput(offer._id, consumer._id, transactionId), session));
    const outcomes = await Promise.allSettled([attempt(new mongoose.Types.ObjectId()), attempt(new mongoose.Types.ObjectId())]);

    expect(outcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter(({ status }) => status === "rejected")).toHaveLength(1);
    expect(await OfferCustomerUsage.findOne({ offerId: offer._id, userId: consumer._id }).lean()).toMatchObject({ usageCount: 1 });
    expect(await OfferRedemption.countDocuments({ offerId: offer._id, userId: consumer._id })).toBe(1);
  });

  it("rejects a usage-limit reduction below a customer's recorded usage", async () => {
    const consumer = await createConsumer();
    const offer = await createOffer({ perCustomerUsageLimit: 2 });
    await inTransaction((session) => recordOfferRedemption(redemptionInput(offer._id, consumer._id), session));
    await inTransaction((session) => recordOfferRedemption(redemptionInput(offer._id, consumer._id), session));

    await expect(updateOffer(String(offer._id), { perCustomerUsageLimit: 1 }, String(offer.createdBy)))
      .rejects.toMatchObject({ statusCode: 409, code: "OFFER_USAGE_LIMIT_REACHED" });
  });

  it("serializes a redemption racing with an Admin usage-limit reduction", async () => {
    const consumer = await createConsumer();
    const offer = await createOffer({ perCustomerUsageLimit: 2 });
    await inTransaction((session) => recordOfferRedemption(redemptionInput(offer._id, consumer._id), session));

    const adminUpdate = updateOffer(String(offer._id), { perCustomerUsageLimit: 1 }, String(offer.createdBy));
    const redemptionAttempt = inTransaction((session) => recordOfferRedemption(
      redemptionInput(offer._id, consumer._id), session,
    ));
    const [updateResult, redemptionResult] = await Promise.allSettled([adminUpdate, redemptionAttempt]);

    const committedOffer = await Offer.findById(offer._id).lean();
    const usage = await OfferCustomerUsage.findOne({ offerId: offer._id, userId: consumer._id }).lean();
    const redemptionCount = await OfferRedemption.countDocuments({ offerId: offer._id, userId: consumer._id });
    expect(committedOffer).not.toBeNull();
    expect(usage).not.toBeNull();
    expect(usage!.usageCount).toBeLessThanOrEqual(committedOffer!.perCustomerUsageLimit);
    expect(redemptionCount).toBe(usage!.usageCount);

    if (committedOffer!.perCustomerUsageLimit === 1) {
      expect(updateResult.status).toBe("fulfilled");
      expect(redemptionResult.status).toBe("rejected");
      expect(redemptionCount).toBe(1);
    } else {
      expect(committedOffer!.perCustomerUsageLimit).toBe(2);
      expect(updateResult.status).toBe("rejected");
      expect(redemptionResult.status).toBe("fulfilled");
      expect(redemptionCount).toBe(2);
    }
  });

  it("requires a subscription and no previously generated order for new-subscriber eligibility", async () => {
    const consumer = await createConsumer();
    const offer = await createOffer({ eligibilityAudience: "new_subscriber" });
    const firstInput = redemptionInput(offer._id, consumer._id);

    await expect(inTransaction((session) => recordOfferRedemption(firstInput, session)))
      .rejects.toMatchObject({ statusCode: 409, code: "OFFER_NOT_ELIGIBLE" });

    await Subscription.create({
      userId: consumer._id,
      productId: new mongoose.Types.ObjectId(),
      quantity: 1,
      frequency: "daily",
      startDate: "2026-01-01",
      status: "active",
    });
    await expect(inTransaction((session) => recordOfferRedemption(firstInput, session))).resolves.toMatchObject({ replayed: false });
  });

  it("allows only one concurrent new-subscriber redemption across different offers", async () => {
    const consumer = await createConsumer();
    await Subscription.create({
      userId: consumer._id,
      productId: new mongoose.Types.ObjectId(),
      quantity: 1,
      frequency: "daily",
      startDate: "2026-01-01",
      status: "active",
    });
    const firstOffer = await createOffer({ eligibilityAudience: "new_subscriber" });
    const secondOffer = await createOffer({ eligibilityAudience: "new_subscriber" });
    const attempt = (offerId: mongoose.Types.ObjectId) => inTransaction((session) =>
      recordOfferRedemption(redemptionInput(offerId, consumer._id), session));
    const outcomes = await Promise.allSettled([attempt(firstOffer._id), attempt(secondOffer._id)]);

    expect(outcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    const rejected = outcomes.find(({ status }) => status === "rejected");
    expect(rejected?.status).toBe("rejected");
    if (rejected?.status === "rejected") {
      expect(["OFFER_NEW_SUBSCRIBER_ALREADY_USED", "OFFER_NOT_ELIGIBLE"]).toContain(rejected.reason.code);
      expect(rejected.reason.statusCode).toBe(409);
    }
    expect(await OfferRedemption.countDocuments({ userId: consumer._id, eligibilityKey: "new_subscriber" })).toBe(1);
    expect(await OfferCustomerUsage.countDocuments({ userId: consumer._id })).toBe(1);
  });

  it("rejects a new-subscriber offer after any order has previously been generated", async () => {
    const consumer = await createConsumer();
    const offer = await createOffer({ eligibilityAudience: "new_subscriber" });
    await Subscription.create({
      userId: consumer._id,
      productId: new mongoose.Types.ObjectId(),
      quantity: 1,
      frequency: "daily",
      startDate: "2026-01-01",
      status: "active",
    });
    await Order.create({
      userId: consumer._id,
      deliveryDate: "2026-06-10",
      generationRunId: new mongoose.Types.ObjectId(),
      items: [{
        subscriptionId: new mongoose.Types.ObjectId(),
        productId: new mongoose.Types.ObjectId(),
        productName: "Milk",
        productQuantity: 1,
        productUnit: "L",
        subscriptionQuantity: 1,
        unitPricePaise: 100,
        lineTotalPaise: 100,
      }],
      totalAmountPaise: 100,
    });

    await expect(inTransaction((session) => recordOfferRedemption(redemptionInput(offer._id, consumer._id), session)))
      .rejects.toMatchObject({ statusCode: 409, code: "OFFER_NOT_ELIGIBLE" });
  });

  it("uses inclusive startsAt and exclusive endsAt with the supplied server time", async () => {
    const consumer = await createConsumer();
    const startsAt = new Date("2026-06-01T00:00:00.000Z");
    const endsAt = new Date("2026-06-02T00:00:00.000Z");
    const offer = await createOffer({ startsAt, endsAt });
    await expect(inTransaction((session) => recordOfferRedemption(
      redemptionInput(offer._id, consumer._id), session, startsAt,
    ))).resolves.toMatchObject({ replayed: false });

    const otherConsumer = await createConsumer();
    await expect(inTransaction((session) => recordOfferRedemption(
      redemptionInput(offer._id, otherConsumer._id), session, endsAt,
    ))).rejects.toMatchObject({ statusCode: 409, code: "OFFER_NOT_ELIGIBLE" });
  });

  it("allows scheduled offers in their window and rejects draft, disabled, or mismatched transaction types", async () => {
    const consumer = await createConsumer();
    const scheduled = await createOffer({ status: "scheduled" });
    await expect(inTransaction((session) => recordOfferRedemption(
      redemptionInput(scheduled._id, consumer._id), session,
    ))).resolves.toMatchObject({ replayed: false });

    for (const status of ["draft", "disabled"] as const) {
      const offer = await createOffer({ status });
      await expect(inTransaction((session) => recordOfferRedemption(
        redemptionInput(offer._id, consumer._id), session,
      ))).rejects.toMatchObject({ statusCode: 409, code: "OFFER_NOT_ELIGIBLE" });
    }

    const orderOffer = await createOffer({ type: "order_discount" });
    await expect(inTransaction((session) => recordOfferRedemption({
      ...redemptionInput(orderOffer._id, consumer._id), transactionType: "recharge",
    }, session))).rejects.toMatchObject({ statusCode: 409, code: "OFFER_NOT_ELIGIBLE" });
  });

  it("reports discount totals and customer breakdowns from immutable redemption snapshots", async () => {
    const consumer = new mongoose.Types.ObjectId();
    const otherConsumer = new mongoose.Types.ObjectId();
    const offer = new mongoose.Types.ObjectId();
    await Offer.create({
      _id: offer,
      name: "Usage report offer",
      type: "order_discount",
      status: "active",
      valueType: "fixed_paise",
      value: 500,
      eligibilityAudience: "all_customers",
      startsAt: new Date("2026-01-01T00:00:00.000Z"),
      endsAt: new Date("2027-01-01T00:00:00.000Z"),
      perCustomerUsageLimit: 5,
      createdBy: new mongoose.Types.ObjectId(),
      updatedBy: new mongoose.Types.ObjectId(),
    });
    await OfferRedemption.create([
      redemption({ offerId: offer, userId: consumer }),
      redemption({ offerId: offer, userId: consumer }),
      { ...redemption({ offerId: offer, userId: otherConsumer }), snapshot: { ...redemption({ offerId: offer, userId: otherConsumer }).snapshot, type: "recharge_bonus" } },
    ]);

    await expect(getOfferUsageReport(String(offer))).resolves.toMatchObject({
      redemptionCount: 3,
      totalDiscountPaise: 1000,
      customers: expect.arrayContaining([
        expect.objectContaining({ userId: String(consumer), redemptionCount: 2, totalDiscountPaise: 1000 }),
        expect.objectContaining({ userId: String(otherConsumer), redemptionCount: 1, totalDiscountPaise: 0 }),
      ]),
    });
    await expect(getCustomerOfferUsage(String(offer), String(consumer))).resolves.toMatchObject({
      redemptionCount: 2,
      totalDiscountPaise: 1000,
    });
  });

  it("lists only eligible consumer offers and chooses the greatest savings with an ID tie-break", async () => {
    const consumer = await createConsumer();
    await Subscription.create({ userId: consumer._id, productId: new mongoose.Types.ObjectId(), quantity: 1, frequency: "daily", startDate: "2026-01-01", status: "active" });
    const start = new Date(Date.now() - 60_000);
    const end = new Date(Date.now() + 60 * 60_000);
    const lowId = new mongoose.Types.ObjectId("100000000000000000000001");
    const highId = new mongoose.Types.ObjectId("100000000000000000000002");
    await Offer.create([
      { _id: highId, name: "Tie later", type: "recharge_bonus", status: "active", valueType: "fixed_paise", value: 250, eligibilityAudience: "all_customers", startsAt: start, endsAt: end, perCustomerUsageLimit: 1, createdBy: new mongoose.Types.ObjectId(), updatedBy: new mongoose.Types.ObjectId() },
      { _id: lowId, name: "Tie first", type: "recharge_bonus", status: "scheduled", valueType: "fixed_paise", value: 250, eligibilityAudience: "all_customers", startsAt: start, endsAt: end, perCustomerUsageLimit: 1, createdBy: new mongoose.Types.ObjectId(), updatedBy: new mongoose.Types.ObjectId() },
      { name: "Already used", type: "recharge_bonus", status: "active", valueType: "fixed_paise", value: 500, eligibilityAudience: "all_customers", startsAt: start, endsAt: end, perCustomerUsageLimit: 1, createdBy: new mongoose.Types.ObjectId(), updatedBy: new mongoose.Types.ObjectId() },
    ]);
    const used = await Offer.findOne({ name: "Already used" }).lean();
    await OfferCustomerUsage.create({ offerId: used!._id, userId: consumer._id, usageCount: 1 });
    const offers = await listEligibleConsumerOffers(String(consumer._id), "recharge", 1000);
    expect(offers).toHaveLength(2);
    expect(offers[0]).toMatchObject({ id: String(lowId), estimatedSavingsPaise: 250, selectedForTransaction: true });
    expect(offers[1]).toMatchObject({ id: String(highId), selectedForTransaction: false });
  });

  it("rebuilds streaks from outcomes, preserving vacation dates and breaking on Not Delivered", async () => {
    const consumer = await createConsumer();
    await Subscription.create({
      userId: consumer._id, productId: new mongoose.Types.ObjectId(), quantity: 1,
      frequency: "daily", startDate: "2026-06-01", status: "active",
      pauseRanges: [{ startDate: "2026-06-04", endDate: "2026-06-04" }],
    });
    const dates = ["2026-06-01", "2026-06-02", "2026-06-03", "2026-06-04", "2026-06-05", "2026-06-06", "2026-06-07"];
    for (const [index, deliveryDate] of dates.entries()) {
      const run = await OrderGenerationRun.create({ businessDate: deliveryDate, cutoffAt: new Date(`${deliveryDate}T14:30:00.000Z`), status: "completed" });
      if (index === 3 || index === 5) {
        await OrderGenerationItem.create({ runId: run._id, userId: consumer._id, status: "completed", snapshotReady: true,
          subscriptionResults: [{ subscriptionId: new mongoose.Types.ObjectId(), productId: new mongoose.Types.ObjectId(), outcome: "skipped", reason: index === 3 ? "paused" : "skipped_date" }] });
        continue;
      }
      const order = await Order.create({
        userId: consumer._id, deliveryDate, generationRunId: run._id,
        items: [{ subscriptionId: new mongoose.Types.ObjectId(), productId: new mongoose.Types.ObjectId(), productName: "Milk", productQuantity: 1, productUnit: "L", subscriptionQuantity: 1, unitPricePaise: 100, lineTotalPaise: 100 }],
        subtotalAmountPaise: 100, discountAmountPaise: 0, totalAmountPaise: 100,
        deliveryStatus: index === 2 ? "not_delivered" : "delivered", deliveredAt: new Date(`${deliveryDate}T01:00:00.000Z`),
      });
      await OrderGenerationItem.create({ runId: run._id, userId: consumer._id, status: "completed", snapshotReady: true, orderId: order._id,
        subscriptionResults: [{ subscriptionId: new mongoose.Types.ObjectId(), productId: new mongoose.Types.ObjectId(), outcome: "included" }] });
    }
    await inTransaction((session) => reconcileCustomerStreak(consumer._id, session));
    await expect(getConsumerRewardSummary(String(consumer._id))).resolves.toMatchObject({
      currentStreak: 2,
      lastSuccessfulDeliveryDate: "2026-06-07",
      lastProcessedScheduledDeliveryDate: "2026-06-07",
    });
  });

  it("does not process pending review dates until review finalizes them", async () => {
    const consumer = await createConsumer();
    const deliveryDate = "2026-06-10";
    const run = await OrderGenerationRun.create({ businessDate: deliveryDate, cutoffAt: new Date(`${deliveryDate}T14:30:00.000Z`), status: "completed" });
    const order = await Order.create({
      userId: consumer._id, deliveryDate, generationRunId: run._id,
      items: [{ subscriptionId: new mongoose.Types.ObjectId(), productId: new mongoose.Types.ObjectId(), productName: "Milk", productQuantity: 1, productUnit: "L", subscriptionQuantity: 1, unitPricePaise: 100, lineTotalPaise: 100 }],
      subtotalAmountPaise: 100, discountAmountPaise: 0, totalAmountPaise: 100, deliveryStatus: "pending_review",
    });
    await OrderGenerationItem.create({ runId: run._id, userId: consumer._id, status: "completed", snapshotReady: true, orderId: order._id,
      subscriptionResults: [{ subscriptionId: new mongoose.Types.ObjectId(), productId: new mongoose.Types.ObjectId(), outcome: "included" }] });
    await inTransaction((session) => reconcileCustomerStreak(consumer._id, session));
    await expect(getConsumerRewardSummary(String(consumer._id))).resolves.toMatchObject({ currentStreak: 0 });
    expect((await CustomerStreak.findOne({ userId: consumer._id }).lean())?.lastProcessedScheduledDeliveryDate).toBeUndefined();
  });

  it("awards each configured milestone once under concurrent reconciliation", async () => {
    const consumer = await createConsumer();
    await RewardConfiguration.create({ _id: "default", revision: 1, milestones: [
      { deliveryCount: 7, rewardType: "wallet_credit", valuePaise: 700, enabled: true },
      { deliveryCount: 30, rewardType: "wallet_credit", enabled: false },
      { deliveryCount: 90, rewardType: "wallet_credit", enabled: false },
    ] });
    for (let day = 1; day <= 7; day += 1) {
      const deliveryDate = `2026-07-${String(day).padStart(2, "0")}`;
      const run = await OrderGenerationRun.create({ businessDate: deliveryDate, cutoffAt: new Date(`${deliveryDate}T14:30:00.000Z`), status: "completed" });
      const order = await Order.create({
        userId: consumer._id, deliveryDate, generationRunId: run._id,
        items: [{ subscriptionId: new mongoose.Types.ObjectId(), productId: new mongoose.Types.ObjectId(), productName: "Milk", productQuantity: 1, productUnit: "L", subscriptionQuantity: 1, unitPricePaise: 100, lineTotalPaise: 100 }],
        subtotalAmountPaise: 100, discountAmountPaise: 0, totalAmountPaise: 100, deliveryStatus: "delivered", deliveredAt: new Date(`${deliveryDate}T01:00:00.000Z`),
      });
      await OrderGenerationItem.create({ runId: run._id, userId: consumer._id, status: "completed", snapshotReady: true, orderId: order._id,
        subscriptionResults: [{ subscriptionId: new mongoose.Types.ObjectId(), productId: new mongoose.Types.ObjectId(), outcome: "included" }] });
    }
    const attempts = await Promise.allSettled([
      inTransaction((session) => reconcileCustomerStreak(consumer._id, session)),
      inTransaction((session) => reconcileCustomerStreak(consumer._id, session)),
    ]);
    expect(attempts.some((attempt) => attempt.status === "fulfilled")).toBe(true);
    expect(await RewardAward.countDocuments({ userId: consumer._id, milestoneDays: 7 })).toBe(1);
    expect(await WalletTransaction.countDocuments({ userId: consumer._id, type: "reward_credit" })).toBe(1);
    expect((await Wallet.findOne({ userId: consumer._id }).lean())?.balancePaise).toBe(700);
  });

  it("rolls back the reward wallet credit when the award record write fails", async () => {
    const consumer = await createConsumer();
    await RewardConfiguration.create({ _id: "default", revision: 1, milestones: [
      { deliveryCount: 1, rewardType: "wallet_credit", valuePaise: 500, enabled: true },
    ] });
    const deliveryDate = "2026-10-01";
    const run = await OrderGenerationRun.create({ businessDate: deliveryDate, cutoffAt: new Date(`${deliveryDate}T14:30:00.000Z`), status: "completed" });
    await Order.create({
      userId: consumer._id, deliveryDate, generationRunId: run._id,
      items: [{ subscriptionId: new mongoose.Types.ObjectId(), productId: new mongoose.Types.ObjectId(), productName: "Milk", productQuantity: 1, productUnit: "L", subscriptionQuantity: 1, unitPricePaise: 100, lineTotalPaise: 100 }],
      subtotalAmountPaise: 100, discountAmountPaise: 0, totalAmountPaise: 100, deliveryStatus: "delivered", deliveredAt: new Date(`${deliveryDate}T01:00:00.000Z`),
    });
    const createAward = jest.spyOn(RewardAward, "create").mockRejectedValueOnce(new Error("forced reward award persistence failure"));
    try {
      await expect(inTransaction((session) => reconcileCustomerStreak(consumer._id, session)))
        .rejects.toThrow("forced reward award persistence failure");
    } finally {
      createAward.mockRestore();
    }
    expect(await Wallet.findOne({ userId: consumer._id })).toBeNull();
    expect(await WalletTransaction.countDocuments({ userId: consumer._id, type: "reward_credit" })).toBe(0);
    expect(await RewardAward.countDocuments({ userId: consumer._id })).toBe(0);
    expect(await CustomerStreak.countDocuments({ userId: consumer._id })).toBe(0);
  });
});
