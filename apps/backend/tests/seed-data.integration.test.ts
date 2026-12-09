import mongoose from "mongoose";
import { createHash, randomUUID } from "node:crypto";
import { env } from "../src/config/env";
import { seedCoreData } from "../src/seed/seed";
import { User } from "../src/domains/users/user.model";
import { Product } from "../src/domains/products/product.model";
import { Subscription } from "../src/domains/subscriptions/subscription.model";
import { listSubscriptions } from "../src/domains/subscriptions/subscription.service";
import { RiderRoute } from "../src/domains/routes/rider-route.model";
import { Order } from "../src/domains/orders/order.model";
import { OrderGenerationItem, OrderGenerationRun } from "../src/domains/orders/order-generation.model";
import { Wallet, WalletTransaction } from "../src/domains/wallet/wallet.model";
import { DeliveryAction } from "../src/domains/deliveries/delivery-action.model";
import { Offer } from "../src/domains/offers/offer.model";
import { OfferRedemption } from "../src/domains/offers/offer-redemption.model";
import { OfferCustomerUsage } from "../src/domains/offers/offer-customer-usage.model";
import { getWallet, listWalletTransactions } from "../src/domains/wallet/wallet.service";
import { Settings, SettingsRevision, BusinessCutoffEvent } from "../src/domains/settings/settings.model";
import { RewardConfiguration } from "../src/domains/rewards/reward-configuration.model";
import { CustomerStreak } from "../src/domains/rewards/customer-streak.model";
import { RewardAward } from "../src/domains/rewards/reward-award.model";
import { getActiveBusinessSettings } from "../src/domains/settings/business-calendar.service";
import { listProducts } from "../src/domains/products/product.service";
import { listConsumerDeliveryCalendar } from "../src/domains/deliveries/consumer-calendar.service";
import { listTodayDeliveryStops } from "../src/domains/deliveries/delivery.service";
import { listEligibleConsumerOffers } from "../src/domains/offers/offer.service";
import { getConsumerRewardSummary } from "../src/domains/rewards/reward.service";
import { getTomorrowDemand } from "../src/domains/orders/order-demand.service";
import { getRouteDeliveryStatus } from "../src/domains/routes/route-status.service";
import { getAdminCustomer, listAdminCustomers } from "../src/domains/users/admin-customer.service";
import { addBusinessDays } from "../src/utils/business-time";
import { requestOtp, verifyOtp } from "../src/domains/auth/auth.service";

const enabled = process.env.RUN_SEED_INTEGRATION_TESTS === "true";
const integrationDescribe = enabled ? describe : describe.skip;

integrationDescribe("development seed operational data integration", () => {
  beforeAll(async () => {
    await mongoose.connect(env.MONGODB_URI, { dbName: `worli_seed_${randomUUID().slice(0, 8)}` });
    await Promise.all([
      User.init(), Product.init(), Subscription.init(), RiderRoute.init(), Order.init(), OrderGenerationRun.init(),
      OrderGenerationItem.init(), Wallet.init(), WalletTransaction.init(), DeliveryAction.init(), Offer.init(),
      OfferRedemption.init(), OfferCustomerUsage.init(), Settings.init(), SettingsRevision.init(), BusinessCutoffEvent.init(),
      RewardConfiguration.init(), CustomerStreak.init(), RewardAward.init(),
    ]);
  }, 120_000);

  afterAll(async () => {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }, 30_000);

  it("seeds coherent consumer, rider and admin workflows idempotently across IST business dates", async () => {
    await seedCoreData();
    const business = await getActiveBusinessSettings();
    const today = business.lastBusinessDate;
    const firstHistoryDate = addBusinessDays(today, -7);
    const consumers = await User.find({ role: "consumer", $and: [{ phone: /^900000\d{4}$/ }, { phone: { $ne: "9000000021" } }] }).sort({ phone: 1 }).lean();
    const noSubscriptionConsumer = await User.findOne({ phone: "9000000021", role: "consumer", isActive: true }).lean();
    if (!noSubscriptionConsumer) throw new Error("Seeded no-subscription consumer is missing");
    const allDemoConsumers = await User.countDocuments({ role: "consumer", phone: /^900000\d{4}$/ });
    const [products, riders, routes, subscriptions, offers, todayOrders] = await Promise.all([
      Product.find().lean(), User.find({ role: "rider", phone: /^911000000[12]$/ }).lean(),
      RiderRoute.find({ name: { $in: ["Bengaluru North Route", "Bengaluru South Route"] } }).lean(),
      Subscription.find({ userId: { $in: consumers.map((customer) => customer._id) }, status: "active" }).lean(),
      Offer.find({ name: { $in: ["Demo order savings", "Demo recharge bonus"] } }).lean(),
      Order.find({ deliveryDate: today, status: "scheduled" }).lean(),
    ]);

    expect(consumers).toHaveLength(20);
    expect(allDemoConsumers).toBe(21);
    expect(noSubscriptionConsumer).toMatchObject({
      name: "Demo Consumer 21",
      isActive: true,
      address: expect.stringContaining("Bengaluru"),
      deliveryInstructions: expect.any(String),
    });
    expect(noSubscriptionConsumer).not.toHaveProperty("assignedRouteId");
    expect(noSubscriptionConsumer).not.toHaveProperty("assignedRiderId");
    expect(products.length).toBeGreaterThanOrEqual(6);
    expect(riders).toHaveLength(2);
    expect(routes).toHaveLength(2);
    expect(subscriptions).toHaveLength(20);
    expect(new Set(subscriptions.map((subscription) => String(subscription.userId))).size).toBe(20);
    expect(await Subscription.countDocuments({ userId: noSubscriptionConsumer._id })).toBe(0);
    await expect(requestOtp("9000000021")).resolves.toHaveProperty("message");
    await expect(verifyOtp("9000000021", "123456")).resolves.toHaveProperty("token", expect.any(String));
    await expect(listSubscriptions(String(noSubscriptionConsumer._id))).resolves.toEqual([]);
    expect(todayOrders.length).toBeGreaterThanOrEqual(20);
    expect(offers.map((offer) => offer.type).sort()).toEqual(["order_discount", "recharge_bonus"]);

    const historyOrders = await Order.find({ deliveryDate: { $gte: firstHistoryDate, $lt: today }, userId: { $in: consumers.map((consumer) => consumer._id) } }).lean();
    expect(new Set(historyOrders.map((order) => order.deliveryDate)).size).toBe(7);
    expect(historyOrders.some((order) => order.deliveryStatus === "delivered")).toBe(true);
    expect(historyOrders.some((order) => order.deliveryStatus === "not_delivered")).toBe(true);
    const skippedHistory = await OrderGenerationItem.find({ status: "completed", userId: { $in: consumers.map((consumer) => consumer._id) }, "subscriptionResults.reason": "skipped_date" }).lean();
    expect(skippedHistory.length).toBeGreaterThan(0);

    const todayAssigned = todayOrders.filter((order) => order.assignedRiderId && order.assignedRouteId);
    expect(todayAssigned.length).toBeGreaterThanOrEqual(20);
    for (const order of historyOrders) {
      const debit = await WalletTransaction.findOne({ orderId: order._id, type: "delivery_debit" }).lean();
      if (order.deliveryStatus === "delivered") expect(debit?.amountPaise).toBe(order.totalAmountPaise);
      else expect(debit).toBeNull();
      if (order.deliveryStatus === "delivered" || order.deliveryStatus === "not_delivered") {
        await expect(DeliveryAction.exists({ orderId: order._id })).resolves.toBeTruthy();
      }
    }
    for (const consumer of consumers) {
      const wallet = await Wallet.findOne({ userId: consumer._id }).lean();
      const ledger = await WalletTransaction.aggregate([
        { $match: { userId: consumer._id } }, { $group: { _id: null, balance: { $sum: "$balanceDeltaPaise" } } },
      ]);
      expect(wallet?.balancePaise).toBe(ledger[0]?.balance ?? 0);
    }

    const firstConsumer = consumers[1];
    const calendarConsumer = consumers[0];
    const riderId = String(todayAssigned[0].assignedRiderId);
    const [catalogue, subscriptionsForConsumer, wallet, walletStatement, calendar, deliveredCalendar, stops, consumerOffers, rechargeOffers, rewards, demand, routeStatus, customers, customer] = await Promise.all([
      listProducts(), listSubscriptions(String(firstConsumer._id)), getWallet(String(firstConsumer._id)), listWalletTransactions(String(firstConsumer._id)),
      listConsumerDeliveryCalendar(String(calendarConsumer._id), firstHistoryDate, today),
      listConsumerDeliveryCalendar(String(firstConsumer._id), firstHistoryDate, today),
      listTodayDeliveryStops(riderId), listEligibleConsumerOffers(String(firstConsumer._id), "order"),
      listEligibleConsumerOffers(String(firstConsumer._id), "recharge", 10_000),
      getConsumerRewardSummary(String(firstConsumer._id)), getTomorrowDemand(), getRouteDeliveryStatus(),
      listAdminCustomers(), getAdminCustomer(String(firstConsumer._id)),
    ]);
    expect(catalogue.length).toBeGreaterThanOrEqual(6);
    expect(subscriptionsForConsumer.length).toBeGreaterThan(0);
    expect(wallet.balancePaise).toBeGreaterThan(0);
    expect(walletStatement.some((entry) => entry.type === "delivery_debit")).toBe(true);
    expect(deliveredCalendar.some((entry) => entry.status === "delivered")).toBe(true);
    expect(calendar.some((entry) => entry.status === "not_delivered")).toBe(true);
    expect(calendar.some((entry) => entry.status === "skipped")).toBe(true);
    expect(stops.length).toBeGreaterThan(0);
    expect(consumerOffers.length).toBeGreaterThan(0);
    expect(rechargeOffers.length).toBeGreaterThan(0);
    expect(rewards.currentStreak).toBeGreaterThanOrEqual(0);
    expect(demand.deliveryDate).toBe(addBusinessDays(today, 1));
    expect(routeStatus.routes.some((route) => route.delivered > 0 || route.pending > 0 || route.notDelivered > 0)).toBe(true);
    expect(customers.length).toBeGreaterThanOrEqual(20);
    expect(customer.subscriptions.length).toBeGreaterThan(0);
    expect(customer.walletBalancePaise).toBeGreaterThan(0);

    const oldSeedSubscriptionId = new mongoose.Types.ObjectId(createHash("sha256")
      .update(`subscription:${String(noSubscriptionConsumer._id)}`).digest("hex").slice(0, 24));
    await Subscription.create({
      _id: oldSeedSubscriptionId,
      userId: noSubscriptionConsumer._id,
      productId: products[0]._id,
      quantity: 1,
      frequency: "daily",
      startDate: today,
      status: "active",
    });
    const preservedConsumerSubscriptions = await Subscription.find({ userId: { $in: consumers.map((consumer) => consumer._id) } })
      .sort({ userId: 1, _id: 1 }).lean();

    const countsBefore = {
      users: await User.countDocuments(), products: await Product.countDocuments(), subscriptions: await Subscription.countDocuments(),
      orders: await Order.countDocuments(), actions: await DeliveryAction.countDocuments(), ledger: await WalletTransaction.countDocuments(),
      runs: await OrderGenerationRun.countDocuments(), items: await OrderGenerationItem.countDocuments(),
    };
    const balancesBefore = await Wallet.find().sort({ userId: 1 }).select("userId balancePaise").lean();
    const currentRun = await OrderGenerationRun.findOne({ businessDate: today }).lean();
    expect(currentRun?.status).toBe("completed");
    const preservedCompletedItems = await OrderGenerationItem.find({ runId: currentRun?._id, status: "completed", userId: { $nin: [consumers[0]._id, consumers[1]._id] } })
      .select("userId orderId status completedAt").sort({ userId: 1 }).lean();
    await OrderGenerationItem.deleteOne({ runId: currentRun?._id, userId: consumers[0]._id });
    await OrderGenerationItem.updateOne({ runId: currentRun?._id, userId: consumers[1]._id }, { $set: { status: "pending" } });
    expect(await OrderGenerationItem.countDocuments({ runId: currentRun?._id, userId: { $in: consumers.map((consumer) => consumer._id) }, status: "completed" }))
      .toBeLessThan(consumers.length);

    const failPendingItemRepair = jest.spyOn(OrderGenerationItem, "updateOne").mockRejectedValueOnce(new Error("forced generation item repair failure"));
    await expect(seedCoreData()).rejects.toThrow("forced generation item repair failure");
    failPendingItemRepair.mockRestore();
    expect((await OrderGenerationRun.findById(currentRun?._id).lean())?.status).toBe("running");
    expect(await Subscription.countDocuments({ userId: noSubscriptionConsumer._id })).toBe(0);
    expect(await OrderGenerationItem.countDocuments({ runId: currentRun?._id, userId: { $in: consumers.map((consumer) => consumer._id) }, status: "completed" }))
      .toBeLessThan(consumers.length);

    await seedCoreData();
    const countsAfter = {
      users: await User.countDocuments(), products: await Product.countDocuments(), subscriptions: await Subscription.countDocuments(),
      orders: await Order.countDocuments(), actions: await DeliveryAction.countDocuments(), ledger: await WalletTransaction.countDocuments(),
      runs: await OrderGenerationRun.countDocuments(), items: await OrderGenerationItem.countDocuments(),
    };
    expect({ ...countsAfter, subscriptions: countsAfter.subscriptions + 1 }).toEqual(countsBefore);
    expect(await Subscription.find({ userId: { $in: consumers.map((consumer) => consumer._id) } }).sort({ userId: 1, _id: 1 }).lean())
      .toEqual(preservedConsumerSubscriptions);
    expect(await Wallet.find().sort({ userId: 1 }).select("userId balancePaise").lean()).toEqual(balancesBefore);
    const repairedRun = await OrderGenerationRun.findOne({ businessDate: today }).lean();
    expect(repairedRun?.status).toBe("completed");
    const repairedItems = await OrderGenerationItem.find({ runId: repairedRun?._id, userId: { $in: consumers.map((consumer) => consumer._id) } }).sort({ userId: 1 }).lean();
    expect(repairedItems).toHaveLength(consumers.length);
    expect(repairedItems.every((item) => item.status === "completed")).toBe(true);
    expect(repairedItems.find((item) => String(item.userId) === String(consumers[0]._id))?.orderId)
      .toEqual((await Order.findOne({ userId: consumers[0]._id, deliveryDate: today }).lean())?._id);
    expect(repairedItems.find((item) => String(item.userId) === String(consumers[1]._id))?.status).toBe("completed");
    const completedItemsAfter = await OrderGenerationItem.find({ runId: repairedRun?._id, status: "completed", userId: { $nin: [consumers[0]._id, consumers[1]._id] } })
      .select("userId orderId status completedAt").sort({ userId: 1 }).lean();
    expect(completedItemsAfter).toEqual(preservedCompletedItems);
  }, 300_000);
});
