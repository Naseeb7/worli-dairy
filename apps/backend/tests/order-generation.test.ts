import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { env } from "../src/config/env";
import { Order } from "../src/domains/orders/order.model";
import { AddOn } from "../src/domains/orders/add-on.model";
import { OrderGenerationItem, OrderGenerationRun } from "../src/domains/orders/order-generation.model";
import {
  assertBackfillEligible, backfillMissedOrderGeneration, generateOrders, generationContextAt,
  generationCutoffHasPassed, retryFailedOrderGeneration,
} from "../src/domains/orders/order-generation.service";
import { Product } from "../src/domains/products/product.model";
import { getGenerationCutoffContext } from "../src/domains/settings/business-calendar.service";
import { BusinessCutoffEvent, Settings, SettingsRevision } from "../src/domains/settings/settings.model";
import { Subscription } from "../src/domains/subscriptions/subscription.model";
import { User } from "../src/domains/users/user.model";
import { RiderRoute } from "../src/domains/routes/rider-route.model";
import { Wallet, WalletTransaction } from "../src/domains/wallet/wallet.model";
import { Offer } from "../src/domains/offers/offer.model";
import { OfferCustomerUsage } from "../src/domains/offers/offer-customer-usage.model";
import { OfferRedemption } from "../src/domains/offers/offer-redemption.model";
import { addBusinessDays, businessTimeAt, instantAtBusinessTime } from "../src/utils/business-time";
import { calculateAppliedOfferAmountPaise } from "../src/domains/offers/offer.service";
import { createConsumerAddOn } from "../src/domains/orders/add-on.service";

const runIntegration = process.env.RUN_ORDER_GENERATION_INTEGRATION_TESTS === "true";
const integrationDescribe = runIntegration ? describe : describe.skip;

describe("order offer discount calculation", () => {
  it("caps fixed discounts at the order subtotal", () => {
    expect(calculateAppliedOfferAmountPaise({ valueType: "fixed_paise", value: 1500 }, 1000)).toBe(1000);
  });

  it("rounds percentage discounts down to whole paise and supports 100 percent", () => {
    expect(calculateAppliedOfferAmountPaise({ valueType: "percentage", value: 33 }, 101)).toBe(33);
    expect(calculateAppliedOfferAmountPaise({ valueType: "percentage", value: 100 }, 101)).toBe(101);
    expect(calculateAppliedOfferAmountPaise({ valueType: "percentage", value: 1 }, 1)).toBe(0);
  });
});

describe("generation business time", () => {
  it("uses the scheduled cutoff instant and the next business date at, before, and after 20:00 IST", () => {
    const before = generationContextAt(new Date("2026-12-08T14:29:00.000Z"), "20:00", "Asia/Kolkata");
    const at = generationContextAt(new Date("2026-12-08T14:30:00.000Z"), "20:00", "Asia/Kolkata");
    const after = generationContextAt(new Date("2026-12-08T14:31:00.000Z"), "20:00", "Asia/Kolkata");

    expect(before.deliveryDate).toBe("2026-12-08");
    expect(before.cutoffAt.toISOString()).toBe("2026-12-07T14:30:00.000Z");
    expect(at.deliveryDate).toBe("2026-12-09");
    expect(at.cutoffAt.toISOString()).toBe("2026-12-08T14:30:00.000Z");
    expect(after).toEqual(at);
  });

  it("converts a persisted business timezone without using the machine timezone", () => {
    const now = new Date("2026-12-08T20:01:00.000Z");
    const context = generationContextAt(now, "20:00", "UTC");
    expect(context.deliveryDate).toBe("2026-12-09");
    expect(context.cutoffAt.toISOString()).toBe("2026-12-08T20:00:00.000Z");
  });

  it("does not allow a new scheduler run before the current cutoff, but allows it at the boundary", () => {
    const context = {
      deliveryDate: "2026-12-09",
      cutoffAt: new Date("2026-12-07T14:30:00.000Z"),
      settingsRevision: 0,
      settingsSnapshot: { subscriptionCutoff: "20:00", riderLockout: "07:00", timezone: "Asia/Kolkata" },
    };
    expect(generationCutoffHasPassed(new Date("2026-12-08T14:29:00.000Z"), context)).toBe(false);
    expect(generationCutoffHasPassed(new Date("2026-12-08T14:30:00.000Z"), {
      ...context, cutoffAt: new Date("2026-12-08T14:30:00.000Z"),
    })).toBe(true);
  });

  it("allows only the latest missed delivery date before its lockout for Admin backfill", () => {
    const context = {
      deliveryDate: "2026-12-09",
      cutoffAt: new Date("2026-12-08T14:30:00.000Z"),
      settingsRevision: 0,
      settingsSnapshot: { subscriptionCutoff: "20:00", riderLockout: "07:00", timezone: "Asia/Kolkata" },
    };
    expect(() => assertBackfillEligible("2026-12-09", new Date("2026-12-09T01:29:00.000Z"), context, false)).not.toThrow();
    expect(() => assertBackfillEligible("2026-12-09", new Date("2026-12-09T01:30:00.000Z"), context, false))
      .toThrow(expect.objectContaining({ code: "ORDER_GENERATION_BACKFILL_NOT_ALLOWED" }));
    expect(() => assertBackfillEligible("2026-12-08", new Date("2026-12-09T01:00:00.000Z"), context, false))
      .toThrow(expect.objectContaining({ code: "ORDER_GENERATION_BACKFILL_NOT_ALLOWED" }));
    expect(() => assertBackfillEligible("2026-12-09", new Date("2026-12-09T01:00:00.000Z"), context, true))
      .toThrow(expect.objectContaining({ code: "ORDER_GENERATION_BACKFILL_NOT_ALLOWED" }));
    expect(() => assertBackfillEligible("2026-12-09", new Date("2026-12-08T14:29:00.000Z"), context, false))
      .toThrow(expect.objectContaining({ code: "ORDER_GENERATION_BACKFILL_NOT_ALLOWED" }));
  });
});

integrationDescribe("order generation integration", () => {
  let localDate: string;
  let cutoffAt: Date;
  let triggerAt: Date;
  let deliveryDate: string;

  beforeAll(async () => {
    await mongoose.connect(env.MONGODB_URI, { dbName: `worli_order_test_${randomUUID().slice(0, 8)}` });
    await Promise.all([
      User.init(), RiderRoute.init(), Product.init(), Settings.init(), SettingsRevision.init(), BusinessCutoffEvent.init(), Subscription.init(), Wallet.init(), WalletTransaction.init(),
      Order.init(), OrderGenerationRun.init(), OrderGenerationItem.init(), AddOn.init(), Offer.init(), OfferCustomerUsage.init(), OfferRedemption.init(),
    ]);
  });

  afterEach(async () => {
    await Promise.all([
      Order.deleteMany({}), AddOn.deleteMany({}), OrderGenerationItem.deleteMany({}), OrderGenerationRun.deleteMany({}),
      OfferRedemption.deleteMany({}), OfferCustomerUsage.deleteMany({}), Offer.deleteMany({}),
      WalletTransaction.deleteMany({}), Wallet.deleteMany({}), Subscription.deleteMany({}), Product.deleteMany({}), RiderRoute.deleteMany({}),
      BusinessCutoffEvent.deleteMany({}), SettingsRevision.deleteMany({}), Settings.deleteMany({}), User.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  });

  beforeEach(async () => {
    localDate = businessTimeAt(new Date(), "Asia/Kolkata").date;
    cutoffAt = instantAtBusinessTime(localDate, "20:00", "Asia/Kolkata");
    triggerAt = new Date(Math.max(cutoffAt.getTime() + 5 * 60_000, Date.now()));
    deliveryDate = addBusinessDays(localDate, 1);
    await Settings.create({ _id: "app", subscriptionCutoff: "20:00", timezone: "Asia/Kolkata" });
  });

  async function createConsumer(name: string) {
    return User.create({ name, phone: `9${randomUUID().replace(/\D/g, "").slice(0, 9)}`, role: "consumer" });
  }

  async function createSubscription(userId: mongoose.Types.ObjectId, productId: mongoose.Types.ObjectId) {
    return Subscription.create({ userId, productId, quantity: 2, frequency: "daily", startDate: deliveryDate, status: "active" });
  }

  async function createLedgerEntry(
    userId: mongoose.Types.ObjectId,
    walletId: mongoose.Types.ObjectId,
    values: { id: string; delta: number; balanceAfter: number; createdAt: Date },
  ) {
    await WalletTransaction.create({
      userId,
      walletId,
      type: values.delta >= 0 ? "admin_credit" : "admin_debit",
      amountPaise: Math.abs(values.delta),
      balanceDeltaPaise: values.delta,
      balanceAfterPaise: values.balanceAfter,
      reason: "Integration test ledger event",
      idempotencyKey: values.id,
      createdAt: values.createdAt,
      updatedAt: values.createdAt,
    });
  }

  async function createOrderOffer(values: Record<string, unknown> = {}) {
    const actorId = new mongoose.Types.ObjectId();
    const now = new Date();
    return Offer.create({
      name: "Order generation discount",
      type: "order_discount",
      status: "active",
      valueType: "fixed_paise",
      value: 500,
      eligibilityAudience: "all_customers",
      startsAt: new Date(now.getTime() - 60_000),
      endsAt: new Date(now.getTime() + 60 * 60_000),
      perCustomerUsageLimit: 1,
      createdBy: actorId,
      updatedBy: actorId,
      ...values,
    });
  }

  it("creates one consolidated order, freezes cutoff eligibility, and records inactive-product skips", async () => {
    const activeProduct = await Product.create({ name: "Generation Active Milk", pricePaise: 5000, quantity: 1, unit: "L", isActive: true });
    const inactiveProduct = await Product.create({ name: "Generation Inactive Milk", pricePaise: 800, quantity: 1, unit: "L", isActive: false });
    const eligibleUser = await createConsumer("Eligible Consumer");
    const assignedRider = await User.create({ name: "Assigned Delivery Rider", phone: `9${randomUUID().replace(/\D/g, "").slice(0, 9)}`, role: "rider" });
    const assignedRoute = await RiderRoute.create({ name: "Generation Snapshot Route", riderId: assignedRider._id, isActive: true });
    await User.updateOne({ _id: eligibleUser._id }, { $set: { assignedRiderId: assignedRider._id, assignedRouteId: assignedRoute._id, routeStopOrder: 3 } });
    const excludedUser = await createConsumer("Late Recharge Consumer");
    const activeSub = await createSubscription(eligibleUser._id, activeProduct._id);
    const unavailableSub = await createSubscription(eligibleUser._id, inactiveProduct._id);
    const excludedSub = await createSubscription(excludedUser._id, activeProduct._id);
    const negativeUser = await createConsumer("Negative Balance Consumer");
    const negativeSub = await createSubscription(negativeUser._id, activeProduct._id);
    const eligibleWallet = await Wallet.create({ userId: eligibleUser._id, balancePaise: 1 });
    const excludedWallet = await Wallet.create({ userId: excludedUser._id, balancePaise: 100 });
    const negativeWallet = await Wallet.create({ userId: negativeUser._id, balancePaise: -1 });
    await createLedgerEntry(eligibleUser._id, eligibleWallet._id, {
      id: "eligible-before-cutoff", delta: 1, balanceAfter: 1, createdAt: new Date(cutoffAt.getTime() - 1),
    });
    await createLedgerEntry(excludedUser._id, excludedWallet._id, {
      id: "late-recharge", delta: 100, balanceAfter: 100, createdAt: new Date(cutoffAt.getTime() + 1),
    });
    await createLedgerEntry(negativeUser._id, negativeWallet._id, {
      id: "negative-before-cutoff", delta: -1, balanceAfter: -1, createdAt: new Date(cutoffAt.getTime() - 1),
    });

    const [first, duplicate] = await Promise.all([generateOrders(triggerAt), generateOrders(triggerAt)]);
    const order = await Order.findOne({ userId: eligibleUser._id, deliveryDate }).lean();
    const eligibleItem = await OrderGenerationItem.findOne({ runId: first.run?._id, userId: eligibleUser._id }).lean();
    const excludedItem = await OrderGenerationItem.findOne({ runId: first.run?._id, userId: excludedUser._id }).lean();

    expect(first.acquired).not.toBe(duplicate.acquired);
    expect(first.run).toMatchObject({
      businessDate: deliveryDate,
      cutoffAt,
      settingsRevision: 0,
      settingsSnapshot: { subscriptionCutoff: "20:00", riderLockout: "07:00", timezone: "Asia/Kolkata" },
    });
    expect((await Order.countDocuments({ deliveryDate }))).toBe(1);
    expect(order).toMatchObject({
      status: "scheduled",
      deliveryStatus: "open",
      assignedRiderId: assignedRider._id,
      assignedRouteId: assignedRoute._id,
      routeName: assignedRoute.name,
      routeStopOrder: 3,
      subtotalAmountPaise: 10000,
      discountAmountPaise: 0,
      totalAmountPaise: 10000,
      items: [{ subscriptionId: activeSub._id, productId: activeProduct._id, unitPricePaise: 5000, lineTotalPaise: 10000 }],
    });
    expect(eligibleItem).toMatchObject({ walletBalancePaiseAtCutoff: 1, walletEligibleAtCutoff: true, status: "completed" });
    expect(eligibleItem?.subscriptionResults).toEqual(expect.arrayContaining([
      expect.objectContaining({ subscriptionId: unavailableSub._id, outcome: "skipped", reason: "product_unavailable" }),
    ]));
    expect(excludedItem).toMatchObject({ walletBalancePaiseAtCutoff: 0, walletEligibleAtCutoff: false, status: "completed" });
    expect(excludedItem?.subscriptionResults).toEqual(expect.arrayContaining([
      expect.objectContaining({ subscriptionId: excludedSub._id, outcome: "skipped", reason: "wallet_ineligible" }),
    ]));
    const negativeItem = await OrderGenerationItem.findOne({ runId: first.run?._id, userId: negativeUser._id }).lean();
    expect(negativeItem).toMatchObject({ walletBalancePaiseAtCutoff: -1, walletEligibleAtCutoff: false, status: "completed" });
    expect(negativeItem?.subscriptionResults).toEqual(expect.arrayContaining([
      expect.objectContaining({ subscriptionId: negativeSub._id, outcome: "skipped", reason: "wallet_ineligible" }),
    ]));
    expect((await Wallet.findById(eligibleWallet._id).lean())?.balancePaise).toBe(1);
    expect(await OfferRedemption.countDocuments({ transactionType: "order" })).toBe(0);

    await Product.updateOne({ _id: activeProduct._id }, { $set: { pricePaise: 9000 } });
    await generateOrders(triggerAt);
    const unchangedOrder = await Order.findOne({ userId: eligibleUser._id, deliveryDate }).lean();
    expect(unchangedOrder?.items[0].unitPricePaise).toBe(5000);
    expect((await Subscription.findById(unavailableSub._id).lean())?.status).toBe("active");
  });

  it("creates idempotent cutoff-eligible add-ons and snapshots them into the existing order generation flow", async () => {
    const product = await Product.create({ name: "One-time Yogurt", pricePaise: 225, quantity: 2, unit: "cup", isActive: true });
    const user = await createConsumer("Add-on Only Consumer");
    const targetDate = addBusinessDays(deliveryDate, 1);
    const addOnCutoff = instantAtBusinessTime(deliveryDate, "20:00", "Asia/Kolkata");
    const wallet = await Wallet.create({ userId: user._id, balancePaise: 1 });
    await createLedgerEntry(user._id, wallet._id, {
      id: "addon-cutoff-credit", delta: 1, balanceAfter: 1, createdAt: new Date(addOnCutoff.getTime() - 1),
    });

    const [first, concurrentReplay] = await Promise.all([
      createConsumerAddOn(String(user._id), { productId: String(product._id), quantity: 3, idempotencyKey: "yogurt-once" }, triggerAt),
      createConsumerAddOn(String(user._id), { productId: String(product._id), quantity: 3, idempotencyKey: "yogurt-once" }, triggerAt),
    ]);
    const replay = await createConsumerAddOn(String(user._id), { productId: String(product._id), quantity: 3, idempotencyKey: "yogurt-once" }, triggerAt);
    expect(first).toMatchObject({ deliveryDate: targetDate, status: "pending" });
    expect(concurrentReplay.id).toBe(first.id);
    expect(replay).toMatchObject({ id: first.id, replayed: true });
    await expect(createConsumerAddOn(String(user._id), { productId: String(product._id), quantity: 4, idempotencyKey: "yogurt-once" }, triggerAt))
      .rejects.toMatchObject({ statusCode: 409, code: "IDEMPOTENCY_KEY_CONFLICT" });

    const generated = await generateOrders(new Date(addOnCutoff.getTime() + 5 * 60_000));
    const order = await Order.findOne({ userId: user._id, deliveryDate: targetDate }).lean();
    const savedAddOn = await AddOn.findById(first.id).lean();
    expect(generated.run).toMatchObject({ businessDate: targetDate, status: "completed" });
    expect(order).toMatchObject({
      userId: user._id,
      deliveryDate: targetDate,
      subtotalAmountPaise: 675,
      discountAmountPaise: 0,
      totalAmountPaise: 675,
      items: [{ addOnId: new mongoose.Types.ObjectId(first.id), productId: product._id, subscriptionQuantity: 3, lineTotalPaise: 675 }],
    });
    expect(savedAddOn).toMatchObject({ status: "included", orderId: order?._id });
    expect((await Wallet.findById(wallet._id).lean())?.balancePaise).toBe(1);
  }, 20_000);

  it("applies the persisted IST cutoff boundary to one-time add-on delivery dates", async () => {
    const yesterdayCutoff = instantAtBusinessTime(addBusinessDays(localDate, -1), "20:00", "Asia/Kolkata");
    const todayCutoff = instantAtBusinessTime(localDate, "20:00", "Asia/Kolkata");
    await Settings.updateOne({ _id: "app" }, { $set: {
      calendarInitialized: true,
      lastCutoffAt: yesterdayCutoff,
      lastBusinessDate: localDate,
      calendarSequence: 1,
      subscriptionCutoff: "20:00",
      riderLockout: "07:00",
      timezone: "Asia/Kolkata",
    } });
    await SettingsRevision.create({ revision: 0, effectiveAt: new Date(0), subscriptionCutoff: "20:00", riderLockout: "07:00", timezone: "Asia/Kolkata" });
    await BusinessCutoffEvent.create({ cutoffAt: yesterdayCutoff, deliveryDate: localDate, settingsRevision: 0, isAnchor: true });
    const user = await createConsumer("Cutoff Add-on Consumer");
    const products = await Product.create([
      { name: "Before Cutoff Add-on", pricePaise: 100, quantity: 1, unit: "each", isActive: true },
      { name: "At Cutoff Add-on", pricePaise: 100, quantity: 1, unit: "each", isActive: true },
      { name: "After Cutoff Add-on", pricePaise: 100, quantity: 1, unit: "each", isActive: true },
    ]);
    const before = await createConsumerAddOn(String(user._id), { productId: String(products[0]._id), quantity: 1, idempotencyKey: "cutoff-before" }, new Date(todayCutoff.getTime() - 1));
    const at = await createConsumerAddOn(String(user._id), { productId: String(products[1]._id), quantity: 1, idempotencyKey: "cutoff-at" }, todayCutoff);
    const after = await createConsumerAddOn(String(user._id), { productId: String(products[2]._id), quantity: 1, idempotencyKey: "cutoff-after" }, new Date(todayCutoff.getTime() + 1));

    expect(before.deliveryDate).toBe(addBusinessDays(localDate, 1));
    expect(at.deliveryDate).toBe(addBusinessDays(localDate, 2));
    expect(after.deliveryDate).toBe(addBusinessDays(localDate, 2));
  }, 20_000);

  it("skips add-ons for inactive products and records wallet-ineligible add-on dates without an order", async () => {
    const inactiveProduct = await Product.create({ name: "Unavailable Add-on", pricePaise: 100, quantity: 1, unit: "each", isActive: true });
    const inactiveUser = await createConsumer("Inactive Add-on Consumer");
    const unavailable = await createConsumerAddOn(String(inactiveUser._id), {
      productId: String(inactiveProduct._id), quantity: 1, idempotencyKey: "inactive-addon",
    }, triggerAt);
    await Product.updateOne({ _id: inactiveProduct._id }, { $set: { isActive: false } });
    await expect(createConsumerAddOn(String(inactiveUser._id), {
      productId: String(inactiveProduct._id), quantity: 1, idempotencyKey: "now-inactive-addon",
    }, triggerAt)).rejects.toMatchObject({ statusCode: 422, code: "PRODUCT_UNAVAILABLE" });
    await expect(createConsumerAddOn(String(inactiveUser._id), {
      productId: String(new mongoose.Types.ObjectId()), quantity: 1, idempotencyKey: "missing-addon",
    }, triggerAt)).rejects.toMatchObject({ statusCode: 422, code: "PRODUCT_UNAVAILABLE" });

    const noWalletProduct = await Product.create({ name: "Wallet Excluded Add-on", pricePaise: 100, quantity: 1, unit: "each", isActive: true });
    const excludedUser = await createConsumer("No Wallet Add-on Consumer");
    const excluded = await createConsumerAddOn(String(excludedUser._id), {
      productId: String(noWalletProduct._id), quantity: 1, idempotencyKey: "wallet-excluded-addon",
    }, triggerAt);
    const cutoff = instantAtBusinessTime(deliveryDate, "20:00", "Asia/Kolkata");
    await generateOrders(new Date(cutoff.getTime() + 5 * 60_000));

    expect(await AddOn.findById(unavailable.id).lean()).toMatchObject({ status: "product_unavailable" });
    expect(await AddOn.findById(excluded.id).lean()).toMatchObject({ status: "wallet_ineligible" });
    expect(await Order.findOne({ userId: inactiveUser._id, deliveryDate: addBusinessDays(deliveryDate, 1) }).lean()).toBeNull();
    expect(await Order.findOne({ userId: excludedUser._id, deliveryDate: addBusinessDays(deliveryDate, 1) }).lean()).toBeNull();
  }, 20_000);

  it("applies the greatest actual discount and breaks ties by ascending offer ID", async () => {
    const product = await Product.create({ name: "Offer Selection Milk", pricePaise: 500, quantity: 1, unit: "L", isActive: true });
    const user = await createConsumer("Offer Selection Consumer");
    await createSubscription(user._id, product._id);
    const wallet = await Wallet.create({ userId: user._id, balancePaise: 1 });
    await createLedgerEntry(user._id, wallet._id, {
      id: "offer-selection-cutoff-credit", delta: 1, balanceAfter: 1, createdAt: new Date(cutoffAt.getTime() - 1),
    });
    const firstId = new mongoose.Types.ObjectId("000000000000000000000001");
    const secondId = new mongoose.Types.ObjectId("000000000000000000000002");
    const lowerOffer = await createOrderOffer({ _id: firstId, valueType: "fixed_paise", value: 700 });
    await createOrderOffer({ _id: secondId, valueType: "percentage", value: 70 });
    await createOrderOffer({ valueType: "fixed_paise", value: 600 });

    const [firstRun, duplicateRun] = await Promise.all([generateOrders(triggerAt), generateOrders(triggerAt)]);
    expect(firstRun.acquired).not.toBe(duplicateRun.acquired);
    const order = await Order.findOne({ userId: user._id, deliveryDate }).lean();
    expect(order).toMatchObject({
      subtotalAmountPaise: 1000,
      discountAmountPaise: 700,
      totalAmountPaise: 300,
      items: [{ unitPricePaise: 500, lineTotalPaise: 1000 }],
    });
    expect(order?.offerRedemptionId).toBeDefined();
    const redemption = await OfferRedemption.findOne({ transactionType: "order", transactionId: order?._id }).lean();
    expect(redemption).toMatchObject({ offerId: lowerOffer._id, userId: user._id });
    expect(redemption?.snapshot).toMatchObject({ transactionAmountPaise: 1000, appliedAmountPaise: 700 });
    expect(await OfferRedemption.countDocuments({ transactionType: "order", transactionId: order?._id })).toBe(1);
    expect(await OfferCustomerUsage.findOne({ offerId: lowerOffer._id, userId: user._id }).lean()).toMatchObject({ usageCount: 1 });

    await Offer.updateOne({ _id: lowerOffer._id }, { $set: { status: "disabled", value: 100 } });
    await generateOrders(triggerAt);
    const unchanged = await Order.findOne({ userId: user._id, deliveryDate }).lean();
    expect(unchanged?.totalAmountPaise).toBe(300);
    expect(unchanged?.discountAmountPaise).toBe(700);
    expect(await OfferRedemption.countDocuments({ transactionType: "order", transactionId: order?._id })).toBe(1);
  });

  it("allows a 100-percent offer to produce a zero-pay order", async () => {
    const product = await Product.create({ name: "Free Order Milk", pricePaise: 500, quantity: 1, unit: "L", isActive: true });
    const user = await createConsumer("Free Order Consumer");
    await createSubscription(user._id, product._id);
    const wallet = await Wallet.create({ userId: user._id, balancePaise: 1 });
    await createLedgerEntry(user._id, wallet._id, {
      id: "free-order-cutoff-credit", delta: 1, balanceAfter: 1, createdAt: new Date(cutoffAt.getTime() - 1),
    });
    await createOrderOffer({ valueType: "percentage", value: 100 });

    await generateOrders(triggerAt);
    const order = await Order.findOne({ userId: user._id, deliveryDate }).lean();
    expect(order).toMatchObject({ subtotalAmountPaise: 1000, discountAmountPaise: 1000, totalAmountPaise: 0 });
    expect(order?.offerRedemptionId).toBeDefined();
    expect(await OfferRedemption.countDocuments({ transactionType: "order", transactionId: order?._id })).toBe(1);
  });

  it("creates a gross-price order when every matching offer has exhausted usage", async () => {
    const product = await Product.create({ name: "Exhausted Offer Milk", pricePaise: 500, quantity: 1, unit: "L", isActive: true });
    const user = await createConsumer("Exhausted Offer Consumer");
    await createSubscription(user._id, product._id);
    const wallet = await Wallet.create({ userId: user._id, balancePaise: 1 });
    await createLedgerEntry(user._id, wallet._id, {
      id: "exhausted-offer-cutoff-credit", delta: 1, balanceAfter: 1, createdAt: new Date(cutoffAt.getTime() - 1),
    });
    const offer = await createOrderOffer({ perCustomerUsageLimit: 1 });
    await OfferCustomerUsage.create({ offerId: offer._id, userId: user._id, usageCount: 1 });

    await generateOrders(triggerAt);
    const order = await Order.findOne({ userId: user._id, deliveryDate }).lean();
    expect(order).toMatchObject({ subtotalAmountPaise: 1000, discountAmountPaise: 0, totalAmountPaise: 1000 });
    expect(order?.offerRedemptionId).toBeUndefined();
    expect(await OfferRedemption.countDocuments({ transactionType: "order", transactionId: order?._id })).toBe(0);
  });

  it("rolls back order, redemption and usage when generation-item completion fails", async () => {
    const product = await Product.create({ name: "Rollback Offer Milk", pricePaise: 500, quantity: 1, unit: "L", isActive: true });
    const user = await createConsumer("Rollback Offer Consumer");
    await createSubscription(user._id, product._id);
    const wallet = await Wallet.create({ userId: user._id, balancePaise: 1 });
    await createLedgerEntry(user._id, wallet._id, {
      id: "rollback-offer-cutoff-credit", delta: 1, balanceAfter: 1, createdAt: new Date(cutoffAt.getTime() - 1),
    });
    const offer = await createOrderOffer();
    const originalUpdateOne = OrderGenerationItem.updateOne.bind(OrderGenerationItem);
    let forcedFailure = false;
    const updateOne = jest.spyOn(OrderGenerationItem, "updateOne").mockImplementation((async (...args: any[]) => {
      const result = await (originalUpdateOne as (...originalArgs: any[]) => Promise<unknown>)(...args);
      const update = args[1] as { $set?: { orderId?: unknown } };
      if (!forcedFailure && update.$set?.orderId) {
        forcedFailure = true;
        throw new Error("Forced generation-item completion failure");
      }
      return result;
    }) as typeof OrderGenerationItem.updateOne);

    try {
      const result = await generateOrders(triggerAt);
      expect(result.run).toMatchObject({ status: "failed_requires_admin_attention" });
    } finally {
      updateOne.mockRestore();
    }

    expect(forcedFailure).toBe(true);
    expect(await Order.countDocuments({ userId: user._id, deliveryDate })).toBe(0);
    expect(await OfferRedemption.countDocuments({ offerId: offer._id, userId: user._id })).toBe(0);
    expect(await OfferCustomerUsage.findOne({ offerId: offer._id, userId: user._id }).lean()).toBeNull();
  });

  it("reconciles pending add-ons to an existing order without changing its lines or final add-on states", async () => {
    const product = await Product.create({ name: "Existing Order Milk", pricePaise: 500, quantity: 1, unit: "L", isActive: true });
    const user = await createConsumer("Existing Order Consumer");
    const subscription = await createSubscription(user._id, product._id);
    const wallet = await Wallet.create({ userId: user._id, balancePaise: 1 });
    await createLedgerEntry(user._id, wallet._id, {
      id: "existing-order-cutoff-credit", delta: 1, balanceAfter: 1, createdAt: new Date(cutoffAt.getTime() - 1),
    });
    await createOrderOffer();
    const legacyOrder = await Order.create({
      userId: user._id,
      deliveryDate,
      generationRunId: new mongoose.Types.ObjectId(),
      items: [{
        subscriptionId: subscription._id,
        productId: product._id,
        productName: product.name,
        productQuantity: product.quantity,
        productUnit: product.unit,
        subscriptionQuantity: 2,
        unitPricePaise: product.pricePaise,
        lineTotalPaise: 1000,
      }],
      totalAmountPaise: 1000,
      status: "scheduled",
      deliveryStatus: "open",
    });
    const pendingAddOn = await AddOn.create({
      userId: user._id,
      productId: product._id,
      quantity: 1,
      deliveryDate,
      idempotencyKey: "existing-order-addon",
      status: "pending",
    });
    const finalAddOn = await AddOn.create({
      userId: user._id,
      productId: product._id,
      quantity: 1,
      deliveryDate,
      idempotencyKey: "existing-order-final-addon",
      status: "product_unavailable",
    });

    await generateOrders(triggerAt);
    const unchanged = await Order.findById(legacyOrder._id).lean();
    expect(unchanged?.totalAmountPaise).toBe(1000);
    expect(unchanged?.items).toHaveLength(1);
    expect(unchanged?.items).toMatchObject([expect.objectContaining({
      subscriptionId: subscription._id,
      productId: product._id,
      productName: product.name,
      subscriptionQuantity: 2,
      unitPricePaise: 500,
      lineTotalPaise: 1000,
    })]);
    expect(unchanged?.offerRedemptionId).toBeUndefined();
    expect(await OfferRedemption.countDocuments({ transactionType: "order", transactionId: legacyOrder._id })).toBe(0);
    const unchangedPendingAddOn = await AddOn.findById(pendingAddOn._id).lean();
    expect(unchangedPendingAddOn?.status).toBe("pending");
    expect(unchangedPendingAddOn).not.toHaveProperty("orderId");
    const unchangedFinalAddOn = await AddOn.findById(finalAddOn._id).lean();
    expect(unchangedFinalAddOn?.status).toBe("product_unavailable");
    expect(unchangedFinalAddOn).not.toHaveProperty("orderId");
    const run = await OrderGenerationRun.findOne({ businessDate: deliveryDate }).lean();
    expect(run).toMatchObject({ status: "failed_requires_admin_attention" });
    const generationItem = await OrderGenerationItem.findOne({ runId: run?._id, userId: user._id }).lean();
    expect(generationItem).toMatchObject({ status: "failed" });
    expect(generationItem?.failureSummary).toContain("does not contain expected add-on");
  });

  it("gates scheduler creation before cutoff and only backfills the latest missing date once", async () => {
    await expect(generateOrders(new Date(cutoffAt.getTime() - 1)))
      .rejects.toMatchObject({ code: "ORDER_GENERATION_NOT_DUE", statusCode: 409 });
    expect(await OrderGenerationRun.countDocuments({})).toBe(0);

    const result = await backfillMissedOrderGeneration(deliveryDate, triggerAt);
    expect(result.run).toMatchObject({
      businessDate: deliveryDate,
      cutoffAt,
      settingsRevision: 0,
      status: "completed",
    });
    await expect(backfillMissedOrderGeneration(deliveryDate, triggerAt))
      .rejects.toMatchObject({ code: "ORDER_GENERATION_BACKFILL_NOT_ALLOWED", statusCode: 409 });
    expect(await OrderGenerationRun.countDocuments({ businessDate: deliveryDate })).toBe(1);
  });

  it("does not persist a customer snapshot after another worker takes the expired lease", async () => {
    const now = new Date();
    const local = businessTimeAt(now, "Asia/Kolkata");
    let cutoffMinutes = Number(local.time.slice(0, 2)) * 60 + Number(local.time.slice(3)) - 1;
    if (cutoffMinutes < 0) {
      cutoffMinutes += 24 * 60;
    }
    const cutoff = `${String(Math.floor(cutoffMinutes / 60)).padStart(2, "0")}:${String(cutoffMinutes % 60).padStart(2, "0")}`;
    await Settings.updateOne({ _id: "app" }, { $set: { subscriptionCutoff: cutoff, riderLockout: "23:59" } });
    const context = await getGenerationCutoffContext(now);

    const product = await Product.create({ name: "Fenced Snapshot Milk", pricePaise: 300, quantity: 1, unit: "L", isActive: true });
    const user = await createConsumer("Fenced Worker Consumer");
    await Subscription.create({ userId: user._id, productId: product._id, quantity: 2, frequency: "daily", startDate: context.deliveryDate, status: "active" });
    const wallet = await Wallet.create({ userId: user._id, balancePaise: 10 });
    await createLedgerEntry(user._id, wallet._id, {
      id: "fenced-worker-wallet", delta: 10, balanceAfter: 10, createdAt: new Date(context.cutoffAt.getTime() - 1),
    });

    let signalProductRead!: () => void;
    let releaseProductRead!: () => void;
    const productReadStarted = new Promise<void>((resolve) => { signalProductRead = resolve; });
    const productReadGate = new Promise<void>((resolve) => { releaseProductRead = resolve; });
    const originalFind = Product.find.bind(Product);
    const productFind = jest.spyOn(Product, "find").mockImplementation(((...args: any[]) => {
      signalProductRead();
      return productReadGate.then(() => originalFind(...args));
    }) as typeof Product.find);

    const worker = backfillMissedOrderGeneration(context.deliveryDate, now);
    try {
      await productReadStarted;
      const run = await OrderGenerationRun.findOne({ businessDate: context.deliveryDate }).lean();
      expect(run?.leaseToken).toBeDefined();
      await OrderGenerationRun.updateOne({ _id: run?._id }, { $set: { leaseUntil: new Date(Date.now() - 1) } });
      const takeover = await OrderGenerationRun.findOneAndUpdate(
        { _id: run?._id, status: "running", leaseUntil: { $lte: new Date() } },
        { $set: { leaseToken: "replacement-worker-token", leaseUntil: new Date(Date.now() + 5 * 60_000) } },
        { returnDocument: "after" },
      ).lean();
      expect(takeover?.leaseToken).toBe("replacement-worker-token");

      releaseProductRead();
      const result = await worker;
      expect(result.acquired).toBe(false);
      expect(await Order.countDocuments({ deliveryDate: context.deliveryDate })).toBe(0);
      expect(await OrderGenerationItem.findOne({ runId: run?._id, userId: user._id, snapshotReady: true })).toBeNull();
      expect((await OrderGenerationRun.findById(run?._id).lean())?.leaseToken).toBe("replacement-worker-token");
    } finally {
      releaseProductRead();
      productFind.mockRestore();
    }
  }, 15_000);

  it("retries only unresolved customer work and preserves prior results and cutoff snapshots", async () => {
    const product = await Product.create({ name: "Retry Snapshot Milk", pricePaise: 700, quantity: 1, unit: "L", isActive: true });
    const completedUser = await createConsumer("Already Generated Consumer");
    await createSubscription(completedUser._id, product._id);
    const completedWallet = await Wallet.create({ userId: completedUser._id, balancePaise: 1 });
    await createLedgerEntry(completedUser._id, completedWallet._id, {
      id: "completed-before-cutoff", delta: 1, balanceAfter: 1, createdAt: new Date(cutoffAt.getTime() - 1),
    });

    const user = await createConsumer("Retry Consumer");
    await createSubscription(user._id, product._id);
    const wallet = await Wallet.create({ userId: user._id, balancePaise: 1 });
    await createLedgerEntry(user._id, wallet._id, {
      id: "retry-before-cutoff", delta: 1, balanceAfter: 1, createdAt: new Date(cutoffAt.getTime() - 1),
    });

    const transient = Object.assign(new Error("temporary network interruption"), { name: "MongoNetworkError" });
    const originalOrderCreate = Order.create.bind(Order);
    let failedAttempts = 0;
    const orderCreate = jest.spyOn(Order, "create");
    orderCreate.mockImplementation((async (...args: any[]) => {
      const documents = args[0] as Array<{ userId: unknown }>;
      if (documents.some(({ userId }) => String(userId) === String(user._id)) && failedAttempts < 3) {
        failedAttempts += 1;
        throw transient;
      }
      return (originalOrderCreate as (...originalArgs: any[]) => Promise<unknown>)(...args);
    }) as typeof Order.create);

    const failed = await generateOrders(triggerAt);
    orderCreate.mockRestore();
    expect(failed.run).toMatchObject({ status: "failed_requires_admin_attention", attemptsInCycle: 3 });
    const result = await OrderGenerationItem.findOne({ runId: failed.run?._id, userId: user._id }).lean();
    expect(result).toMatchObject({ snapshotReady: true, walletBalancePaiseAtCutoff: 1, walletEligibleAtCutoff: true, status: "pending" });
    expect(await Order.countDocuments({ deliveryDate })).toBe(1);
    expect(await OrderGenerationItem.findOne({ runId: failed.run?._id, userId: completedUser._id, status: "completed" })).not.toBeNull();

    await createLedgerEntry(user._id, wallet._id, {
      id: "retry-after-cutoff-recharge", delta: 100, balanceAfter: 101, createdAt: new Date(cutoffAt.getTime() + 1),
    });
    const retried = await retryFailedOrderGeneration(String(failed.run?._id));
    const order = await Order.findOne({ userId: user._id, deliveryDate }).lean();

    expect(retried.run).toMatchObject({ status: "completed", retryCycle: 1, attemptsInCycle: 1, attemptCount: 4 });
    expect(order).toMatchObject({ totalAmountPaise: 1400, items: [{ unitPricePaise: 700 }] });
    expect((await Order.countDocuments({ deliveryDate }))).toBe(2);
    expect(await OrderGenerationItem.findOne({ runId: failed.run?._id, userId: completedUser._id, status: "completed" })).not.toBeNull();
  }, 30_000);

  it("allows Admin retry after permanent subscription data is corrected", async () => {
    const product = await Product.create({ name: "Corrected Subscription Milk", pricePaise: 500, quantity: 1, unit: "L", isActive: true });
    const user = await createConsumer("Correctable Consumer");
    const subscription = await createSubscription(user._id, product._id);
    const wallet = await Wallet.create({ userId: user._id, balancePaise: 50 });
    await createLedgerEntry(user._id, wallet._id, {
      id: "correctable-before-cutoff", delta: 50, balanceAfter: 50, createdAt: new Date(cutoffAt.getTime() - 1),
    });
    await Subscription.collection.updateOne({ _id: subscription._id }, { $set: { frequency: "invalid_frequency" } });

    const failed = await generateOrders(triggerAt);
    expect(failed.run).toMatchObject({
      status: "failed_requires_admin_attention",
      attemptsInCycle: 1,
      failureSummary: expect.stringContaining("unsupported frequency"),
    });
    expect(await OrderGenerationItem.findOne({ runId: failed.run?._id, userId: user._id, status: "failed" })).not.toBeNull();

    await Subscription.collection.updateOne({ _id: subscription._id }, { $set: { frequency: "daily" } });
    const retried = await retryFailedOrderGeneration(String(failed.run?._id));

    expect(retried.run).toMatchObject({ status: "completed", retryCycle: 1, attemptsInCycle: 1, attemptCount: 2 });
    expect(await Order.countDocuments({ userId: user._id, deliveryDate })).toBe(1);
    expect(await OrderGenerationItem.findOne({ runId: failed.run?._id, userId: user._id, status: "completed" })).not.toBeNull();
  }, 15_000);
});
