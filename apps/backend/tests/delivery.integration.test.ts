import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { env } from "../src/config/env";
import { Order } from "../src/domains/orders/order.model";
import { AddOn } from "../src/domains/orders/add-on.model";
import { OrderGenerationItem, OrderGenerationRun } from "../src/domains/orders/order-generation.model";
import { DeliveryAction } from "../src/domains/deliveries/delivery-action.model";
import {
  listTodayDeliveryStops,
  processDeliveryLockout,
  reviewPendingDeliveryAction,
  submitRiderDeliveryAction,
} from "../src/domains/deliveries/delivery.service";
import { User } from "../src/domains/users/user.model";
import { BusinessCutoffEvent, Settings, SettingsRevision } from "../src/domains/settings/settings.model";
import { Wallet, WalletTransaction } from "../src/domains/wallet/wallet.model";
import { listConsumerDeliveryCalendar } from "../src/domains/deliveries/consumer-calendar.service";
import { updateConsumerDeliveryInstructions } from "../src/domains/users/user.service";
import { CustomerStreak } from "../src/domains/rewards/customer-streak.model";
import { RewardAward } from "../src/domains/rewards/reward-award.model";
import { RewardConfiguration } from "../src/domains/rewards/reward-configuration.model";

const runIntegration = process.env.RUN_DELIVERY_INTEGRATION_TESTS === "true";
const integrationDescribe = runIntegration ? describe : describe.skip;

integrationDescribe("delivery lifecycle integration", () => {
  let consumer: mongoose.Types.ObjectId;
  let rider: mongoose.Types.ObjectId;
  let admin: mongoose.Types.ObjectId;
  let generationRunId: mongoose.Types.ObjectId;

  beforeAll(async () => {
    await mongoose.connect(env.MONGODB_URI, { dbName: `worli_delivery_test_${randomUUID().slice(0, 8)}` });
    await Promise.all([
      User.init(), Order.init(), AddOn.init(), OrderGenerationRun.init(), OrderGenerationItem.init(), DeliveryAction.init(), Wallet.init(), WalletTransaction.init(),
      Settings.init(), SettingsRevision.init(), BusinessCutoffEvent.init(),
      CustomerStreak.init(), RewardAward.init(), RewardConfiguration.init(),
    ]);
  }, 30_000);

  beforeEach(async () => {
    await Promise.all([
      DeliveryAction.deleteMany({}), Order.deleteMany({}), AddOn.deleteMany({}), OrderGenerationItem.deleteMany({}), OrderGenerationRun.deleteMany({}),
      WalletTransaction.deleteMany({}), Wallet.deleteMany({}), User.deleteMany({}),
      BusinessCutoffEvent.deleteMany({}), SettingsRevision.deleteMany({}), Settings.deleteMany({}),
      CustomerStreak.deleteMany({}), RewardAward.deleteMany({}), RewardConfiguration.deleteMany({}),
    ]);
    const [consumerDoc, riderDoc, adminDoc] = await User.create([
      { name: "Delivery Consumer", phone: `9${Date.now()}001`, address: "12 Dairy Lane, Mumbai", deliveryInstructions: "Leave at the blue gate", role: "consumer" },
      { name: "Delivery Rider", phone: `9${Date.now()}002`, role: "rider" },
      { name: "Delivery Admin", phone: `9${Date.now()}003`, role: "admin" },
    ]);
    consumer = consumerDoc._id;
    rider = riderDoc._id;
    admin = adminDoc._id;
    const run = await OrderGenerationRun.create({
      businessDate: "2026-12-09",
      cutoffAt: new Date("2026-12-08T14:30:00.000Z"),
      settingsRevision: 0,
      settingsSnapshot: { subscriptionCutoff: "20:00", riderLockout: "07:00", timezone: "Asia/Kolkata" },
      status: "completed",
    });
    generationRunId = run._id;
    const anchorCutoff = new Date("2026-12-08T14:30:00.000Z");
    await Settings.create({
      _id: "app", subscriptionCutoff: "20:00", riderLockout: "07:00", timezone: "Asia/Kolkata",
      calendarInitialized: true, lastCutoffAt: anchorCutoff, lastBusinessDate: "2026-12-09",
    });
    await SettingsRevision.create({ revision: 0, effectiveAt: new Date(0), subscriptionCutoff: "20:00", riderLockout: "07:00", timezone: "Asia/Kolkata" });
    await BusinessCutoffEvent.create({ cutoffAt: anchorCutoff, deliveryDate: "2026-12-09", settingsRevision: 0, isAnchor: true });
  });

  afterAll(async () => {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  });

  async function createOrder(
    balancePaise = 10_000,
    userId = consumer,
    pricing: { subtotalAmountPaise?: number; discountAmountPaise?: number; totalAmountPaise?: number } = {},
    deliveryDate = "2026-12-09",
  ) {
    const subtotalAmountPaise = pricing.subtotalAmountPaise ?? 2500;
    const discountAmountPaise = pricing.discountAmountPaise ?? 0;
    const totalAmountPaise = pricing.totalAmountPaise ?? subtotalAmountPaise - discountAmountPaise;
    await Wallet.findOneAndUpdate({ userId }, { $setOnInsert: { userId, balancePaise } }, { upsert: true, setDefaultsOnInsert: true });
    return Order.create({
      userId,
      deliveryDate,
      generationRunId,
      items: [{
        subscriptionId: new mongoose.Types.ObjectId(),
        productId: new mongoose.Types.ObjectId(),
        productName: "Milk",
        productQuantity: 1,
        productUnit: "L",
        subscriptionQuantity: 1,
        unitPricePaise: 2500,
        lineTotalPaise: 2500,
      }],
      subtotalAmountPaise,
      discountAmountPaise,
      totalAmountPaise,
      ...(discountAmountPaise > 0 ? { offerRedemptionId: new mongoose.Types.ObjectId() } : {}),
      status: "scheduled",
      assignedRiderId: rider,
      deliveryStatus: "open",
    });
  }

  const deliveredInput = (idempotencyKey: string) => ({
    idempotencyKey,
    outcome: "delivered" as const,
    deviceTimestamp: "2026-12-09T01:29:00.000Z",
    gps: { latitude: 19.076, longitude: 72.8777, accuracyMeters: 8 },
  });

  it("accepts a delivery before lockout and atomically debits once on retries", async () => {
    const order = await createOrder(500);
    const receivedAt = new Date("2026-12-09T01:29:59.999Z");
    const [first, retry] = await Promise.all([
      submitRiderDeliveryAction(String(rider), String(order._id), deliveredInput("delivered-once"), receivedAt),
      submitRiderDeliveryAction(String(rider), String(order._id), deliveredInput("delivered-once"), receivedAt),
    ]);

    expect([first.replayed, retry.replayed].sort()).toEqual([false, true]);
    expect(first.action).toMatchObject({ status: "accepted", outcome: "delivered" });
    expect(retry.action).toMatchObject({ status: "accepted", outcome: "delivered" });
    expect((await Order.findById(order._id).lean())?.deliveryStatus).toBe("delivered");
    expect((await Wallet.findOne({ userId: consumer }).lean())?.balancePaise).toBe(-2000);
    expect(await WalletTransaction.countDocuments({ userId: consumer, type: "delivery_debit" })).toBe(1);
    const actions = await DeliveryAction.find({ orderId: order._id }).lean();
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      source: "rider",
      outcome: "delivered",
      deviceTimestamp: new Date(deliveredInput("delivered-once").deviceTimestamp),
      serverReceivedAt: receivedAt,
      processedAt: receivedAt,
      gps: deliveredInput("delivered-once").gps,
    });
    await expect(submitRiderDeliveryAction(String(rider), String(order._id), deliveredInput("second-action"), receivedAt))
      .rejects.toMatchObject({ statusCode: 409, code: "DELIVERY_ACTION_CONFLICT" });
  });

  it("debits the discounted net payable exactly once", async () => {
    const order = await createOrder(5000, consumer, {
      subtotalAmountPaise: 2500,
      discountAmountPaise: 1000,
      totalAmountPaise: 1500,
    });
    const receivedAt = new Date("2026-12-09T01:29:00.000Z");
    await Promise.all([
      submitRiderDeliveryAction(String(rider), String(order._id), deliveredInput("discounted-delivery"), receivedAt),
      submitRiderDeliveryAction(String(rider), String(order._id), deliveredInput("discounted-delivery"), receivedAt),
    ]);

    expect((await Wallet.findOne({ userId: consumer }).lean())?.balancePaise).toBe(3500);
    expect(await WalletTransaction.countDocuments({ userId: consumer, type: "delivery_debit" })).toBe(1);
    expect(await WalletTransaction.findOne({ userId: consumer, type: "delivery_debit" }).lean()).toMatchObject({
      amountPaise: 1500,
      balanceDeltaPaise: -1500,
      balanceAfterPaise: 3500,
      subtotalAmountPaise: 2500,
      discountAmountPaise: 1000,
      orderId: order._id,
      offerRedemptionId: order.offerRedemptionId,
    });
  });

  it("awards a configured milestone with the delivery in one idempotent transaction", async () => {
    await RewardConfiguration.create({ _id: "default", revision: 1, milestones: [
      { deliveryCount: 7, rewardType: "wallet_credit", valuePaise: 700, enabled: true },
      { deliveryCount: 30, rewardType: "wallet_credit", enabled: false },
      { deliveryCount: 90, rewardType: "wallet_credit", enabled: false },
    ] });
    for (let day = 1; day <= 6; day += 1) {
      const deliveryDate = `2026-12-${String(day).padStart(2, "0")}`;
      const pastOrder = await createOrder(10_000, consumer, {}, deliveryDate);
      await Order.updateOne({ _id: pastOrder._id }, { $set: { deliveryStatus: "delivered", deliveredAt: new Date(`${deliveryDate}T01:00:00.000Z`) } });
    }
    const order = await createOrder();
    const receivedAt = new Date("2026-12-09T01:29:00.000Z");
    await Promise.all([
      submitRiderDeliveryAction(String(rider), String(order._id), deliveredInput("reward-milestone"), receivedAt),
      submitRiderDeliveryAction(String(rider), String(order._id), deliveredInput("reward-milestone"), receivedAt),
    ]);

    expect(await RewardAward.countDocuments({ userId: consumer, milestoneDays: 7 })).toBe(1);
    expect(await WalletTransaction.countDocuments({ userId: consumer, type: "reward_credit" })).toBe(1);
    expect((await WalletTransaction.findOne({ userId: consumer, type: "reward_credit" }).lean())?.amountPaise).toBe(700);
  });

  it("completes and audits a zero-pay delivery without creating a zero-value ledger entry", async () => {
    const order = await createOrder(5000, consumer, {
      subtotalAmountPaise: 2500,
      discountAmountPaise: 2500,
      totalAmountPaise: 0,
    });
    const lockout = new Date("2026-12-09T01:30:00.000Z");
    await processDeliveryLockout(lockout);
    const late = await submitRiderDeliveryAction(String(rider), String(order._id), deliveredInput("zero-pay-late"), new Date(lockout.getTime() + 1));
    const approved = await reviewPendingDeliveryAction(String(order._id), String(admin), {
      decision: "approved",
      reason: "Zero-pay delivery evidence verified",
    });

    expect(late.action.status).toBe("pending_review");
    expect(approved.action).toMatchObject({ status: "approved", reviewDecision: "approved", reviewReason: "Zero-pay delivery evidence verified" });
    expect((await Order.findById(order._id).lean())?.deliveryStatus).toBe("delivered");
    expect((await Wallet.findOne({ userId: consumer }).lean())?.balancePaise).toBe(5000);
    expect(await WalletTransaction.countDocuments({ userId: consumer })).toBe(0);
    expect(await DeliveryAction.countDocuments({ orderId: order._id })).toBe(2);
  });

  it("records Not Delivered without charging the wallet", async () => {
    const order = await createOrder(5000);
    const result = await submitRiderDeliveryAction(String(rider), String(order._id), {
      idempotencyKey: "not-delivered-once",
      outcome: "not_delivered",
      reason: "gate locked",
    }, new Date("2026-12-09T01:00:00.000Z"));

    expect(result.action).toMatchObject({ status: "accepted", reason: "gate locked" });
    expect((await Order.findById(order._id).lean())?.deliveryStatus).toBe("not_delivered");
    expect((await Wallet.findOne({ userId: consumer }).lean())?.balancePaise).toBe(5000);
    expect(await WalletTransaction.countDocuments({ userId: consumer })).toBe(0);
  });

  it("rejects an action from a rider who is not assigned to the order", async () => {
    const order = await createOrder();
    const otherRider = await User.create({ name: "Other Rider", phone: `9${Date.now()}004`, role: "rider" });
    await expect(submitRiderDeliveryAction(String(otherRider._id), String(order._id), deliveredInput("wrong-rider"), new Date("2026-12-09T01:00:00Z")))
      .rejects.toMatchObject({ statusCode: 403, code: "DELIVERY_NOT_ASSIGNED" });
  });

  it("lists only the authenticated rider's stops for the logical business date", async () => {
    const assigned = await createOrder();
    const otherRider = await User.create({ name: "Other Rider", phone: `9${Date.now()}005`, role: "rider" });
    const otherConsumer = await User.create({ name: "Other Consumer", phone: `9${Date.now()}006`, role: "consumer" });
    const otherOrder = await createOrder(10_000, otherConsumer._id);
    await Order.updateOne({ _id: otherOrder._id }, { $set: { assignedRiderId: otherRider._id } });

    const stops = await listTodayDeliveryStops(String(rider), new Date("2026-12-09T01:00:00.000Z"));
    expect(stops).toHaveLength(1);
    expect(stops[0]).toMatchObject({
      orderId: String(assigned._id),
      userId: String(consumer),
      customer: { id: String(consumer), name: "Delivery Consumer", address: "12 Dairy Lane, Mumbai", deliveryInstructions: "Leave at the blue gate" },
      deliveryDate: "2026-12-09",
    });
  });

  it("marks due open stops missed, queues late submissions and charges only after Admin approval", async () => {
    const order = await createOrder(500);
    const lockout = new Date("2026-12-09T01:30:00.000Z");
    await expect(processDeliveryLockout(lockout)).resolves.toEqual({ marked: 1 });
    await expect(processDeliveryLockout(lockout)).resolves.toEqual({ marked: 0 });
    expect((await Order.findById(order._id).lean())?.notDeliveredReason).toBe("missed delivery window");
    expect(await DeliveryAction.findOne({ orderId: order._id, source: "system" }).lean()).toMatchObject({
      serverReceivedAt: lockout,
      effectiveAt: lockout,
      reason: "missed delivery window",
    });

    const late = await submitRiderDeliveryAction(String(rider), String(order._id), deliveredInput("late-delivery"), new Date(lockout.getTime() + 1));
    expect(late.action.status).toBe("pending_review");
    expect((await Wallet.findOne({ userId: consumer }).lean())?.balancePaise).toBe(500);
    expect(await WalletTransaction.countDocuments({ userId: consumer })).toBe(0);

    const approved = await reviewPendingDeliveryAction(String(order._id), String(admin), { decision: "approved", reason: "GPS evidence verified" });
    const secondAdmin = await User.create({ name: "Second Admin", phone: `9${Date.now()}007`, role: "admin" });
    const duplicateDecision = await reviewPendingDeliveryAction(String(order._id), String(secondAdmin._id), { decision: "approved", reason: "GPS evidence verified" });
    expect(approved).toMatchObject({ replayed: false, action: { status: "approved", reviewDecision: "approved" } });
    expect(duplicateDecision).toMatchObject({ replayed: true });
    await expect(reviewPendingDeliveryAction(String(order._id), String(secondAdmin._id), { decision: "rejected", reason: "Conflicting decision" }))
      .rejects.toMatchObject({ statusCode: 409, code: "DELIVERY_REVIEW_CONFLICT" });
    expect(approved.action).toMatchObject({ reviewedBy: String(admin), reviewReason: "GPS evidence verified" });
    const reviewedOrder = await Order.findById(order._id).lean();
    expect(reviewedOrder?.deliveryStatus).toBe("delivered");
    expect(reviewedOrder?.deliveredAt).toEqual(approved.action.reviewedAt && new Date(approved.action.reviewedAt));
    expect(approved.action.deviceTimestamp).toBe(deliveredInput("late-delivery").deviceTimestamp);
    expect((await Wallet.findOne({ userId: consumer }).lean())?.balancePaise).toBe(-2000);
    expect(await WalletTransaction.countDocuments({ userId: consumer, type: "delivery_debit" })).toBe(1);
  });

  it("keeps a rejected late delivery Not Delivered without a debit", async () => {
    const order = await createOrder(5000);
    const lockout = new Date("2026-12-09T01:30:00.000Z");
    await processDeliveryLockout(lockout);
    await submitRiderDeliveryAction(String(rider), String(order._id), deliveredInput("rejected-late-delivery"), new Date(lockout.getTime() + 1));
    const result = await reviewPendingDeliveryAction(String(order._id), String(admin), { decision: "rejected", reason: "Delivery evidence did not match the stop" });

    expect(result.action).toMatchObject({ status: "rejected", reviewDecision: "rejected" });
    expect((await Order.findById(order._id).lean())).toMatchObject({ deliveryStatus: "not_delivered", notDeliveredReason: "missed delivery window" });
    expect((await Wallet.findOne({ userId: consumer }).lean())?.balancePaise).toBe(5000);
    expect(await WalletTransaction.countDocuments({ userId: consumer })).toBe(0);
  });

  it("treats the exact lockout instant as late and rejects idempotency key reuse with different data", async () => {
    const order = await createOrder();
    const lockout = new Date("2026-12-09T01:30:00.000Z");
    const first = await submitRiderDeliveryAction(String(rider), String(order._id), deliveredInput("exact-lockout"), lockout);
    expect(first.action.status).toBe("pending_review");
    await expect(submitRiderDeliveryAction(String(rider), String(order._id), {
      ...deliveredInput("exact-lockout"), gps: { latitude: 18, longitude: 72 },
    }, lockout)).rejects.toMatchObject({ statusCode: 409, code: "IDEMPOTENCY_KEY_CONFLICT" });
  });

  it("allows only one concurrent late action to claim the pending review", async () => {
    const order = await createOrder();
    const lockout = new Date("2026-12-09T01:30:00.000Z");
    await processDeliveryLockout(lockout);
    const results = await Promise.allSettled([
      submitRiderDeliveryAction(String(rider), String(order._id), deliveredInput("late-race-a"), new Date(lockout.getTime() + 1)),
      submitRiderDeliveryAction(String(rider), String(order._id), deliveredInput("late-race-b"), new Date(lockout.getTime() + 1)),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect(await DeliveryAction.countDocuments({ orderId: order._id, status: "pending_review" })).toBe(1);
    expect((await Wallet.findOne({ userId: consumer }).lean())?.balancePaise).toBe(10_000);
    expect(await WalletTransaction.countDocuments({ userId: consumer })).toBe(0);
  });

  it("returns only this consumer's persisted delivered, skipped and not-delivered calendar entries", async () => {
    const delivered = await createOrder();
    await Order.updateOne({ _id: delivered._id }, { $set: { deliveryStatus: "delivered", deliveredAt: new Date("2026-12-09T01:00:00.000Z") } });
    const notDelivered = await createOrder(10_000, consumer, {}, "2026-12-11");
    await Order.updateOne({ _id: notDelivered._id }, { $set: { deliveryStatus: "not_delivered", notDeliveredReason: "gate locked" } });

    const skippedRun = await OrderGenerationRun.create({
      businessDate: "2026-12-10", cutoffAt: new Date("2026-12-09T14:30:00.000Z"), settingsRevision: 0,
      settingsSnapshot: { subscriptionCutoff: "20:00", riderLockout: "07:00", timezone: "Asia/Kolkata" }, status: "completed",
    });
    await OrderGenerationItem.create({
      runId: skippedRun._id, userId: consumer, status: "completed", snapshotReady: true,
      subscriptionResults: [{ subscriptionId: new mongoose.Types.ObjectId(), outcome: "skipped", reason: "paused" }],
    });

    const otherConsumer = await User.create({ name: "Other Calendar Consumer", phone: `9${Date.now()}008`, role: "consumer" });
    await createOrder(1000, otherConsumer._id);

    const entries = await listConsumerDeliveryCalendar(String(consumer), "2026-12-09", "2026-12-11");
    expect(entries).toEqual([
      expect.objectContaining({ deliveryDate: "2026-12-09", status: "delivered", orderId: String(delivered._id) }),
      expect.objectContaining({ deliveryDate: "2026-12-10", status: "skipped", reason: "paused" }),
      expect.objectContaining({ deliveryDate: "2026-12-11", status: "not_delivered", reason: "gate locked" }),
    ]);
  });

  it("persists changed instructions and exposes the latest value in Rider stop details", async () => {
    const order = await createOrder();
    await Order.updateOne({ _id: order._id }, { $set: { assignedRiderId: rider } });
    const updated = await updateConsumerDeliveryInstructions(String(consumer), "Call on arrival; use the side entrance");
    expect(updated).toMatchObject({ address: "12 Dairy Lane, Mumbai", deliveryInstructions: "Call on arrival; use the side entrance" });

    const stops = await listTodayDeliveryStops(String(rider), new Date("2026-12-09T02:00:00.000Z"));
    expect(stops).toEqual(expect.arrayContaining([
      expect.objectContaining({
        orderId: String(order._id),
        customer: expect.objectContaining({
          address: "12 Dairy Lane, Mumbai",
          deliveryInstructions: "Call on arrival; use the side entrance",
        }),
      }),
    ]));
  });

  it("debits the full add-on order amount once only after successful delivery", async () => {
    const wallet = await Wallet.create({ userId: consumer, balancePaise: 5000 });
    const addOn = await AddOn.create({
      userId: consumer, productId: new mongoose.Types.ObjectId(), quantity: 3,
      deliveryDate: "2026-12-09", idempotencyKey: "delivery-addon-debit", status: "pending",
    });
    const order = await Order.create({
      userId: consumer,
      deliveryDate: "2026-12-09",
      generationRunId,
      items: [{
        addOnId: addOn._id, productId: addOn.productId, productName: "Yogurt", productQuantity: 2,
        productUnit: "cup", subscriptionQuantity: 3, unitPricePaise: 225, lineTotalPaise: 675,
      }],
      subtotalAmountPaise: 675,
      discountAmountPaise: 0,
      totalAmountPaise: 675,
      status: "scheduled",
      assignedRiderId: rider,
      deliveryStatus: "open",
    });
    const receivedAt = new Date("2026-12-09T01:29:59.999Z");
    await submitRiderDeliveryAction(String(rider), String(order._id), deliveredInput("addon-delivery-debit"), receivedAt);
    await submitRiderDeliveryAction(String(rider), String(order._id), deliveredInput("addon-delivery-debit"), receivedAt);

    expect((await Wallet.findById(wallet._id).lean())?.balancePaise).toBe(4325);
    expect(await WalletTransaction.countDocuments({ userId: consumer, type: "delivery_debit", amountPaise: 675 })).toBe(1);
  });
});
