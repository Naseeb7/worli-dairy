import mongoose from "mongoose";
import { createHash } from "node:crypto";
import { addBusinessDays, businessTimeAt, instantAtBusinessTime } from "../utils/business-time";
import { Product } from "../domains/products/product.model";
import { User } from "../domains/users/user.model";
import { Subscription } from "../domains/subscriptions/subscription.model";
import { resolveSubscriptionForDate, type SubscriptionScheduleSource } from "../domains/subscriptions/subscription-schedule";
import { RiderRoute } from "../domains/routes/rider-route.model";
import { SettingsRevision, BusinessCutoffEvent } from "../domains/settings/settings.model";
import { getActiveBusinessSettings, getGenerationCutoffContext } from "../domains/settings/business-calendar.service";
import { Order } from "../domains/orders/order.model";
import { OrderGenerationItem, OrderGenerationRun } from "../domains/orders/order-generation.model";
import { DeliveryAction } from "../domains/deliveries/delivery-action.model";
import { Wallet, WalletTransaction } from "../domains/wallet/wallet.model";
import { Offer } from "../domains/offers/offer.model";
import { RewardConfiguration } from "../domains/rewards/reward-configuration.model";
import { reconcileCustomerStreak } from "../domains/rewards/reward.service";
import { DEMO_NO_SUBSCRIPTION_PHONE } from "./seed.constants";

const DEMO_OPENING_BALANCE_PAISE = 1_000_000;
const SEED_LEDGER_KEY = "seed:demo-opening-balance:v1";

type SeedSettings = {
  revision: number;
  cutoffAt: Date;
  settingsSnapshot: { subscriptionCutoff: string; riderLockout: string; timezone: string };
};

function duplicateKey(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

function demoId(value: string): mongoose.Types.ObjectId {
  // Stable IDs make retry-created seed records addressable without adding schema fields.
  const hex = createHash("sha256").update(value).digest("hex").slice(0, 24);
  return new mongoose.Types.ObjectId(hex);
}

async function ensureDemoOffers(adminId: mongoose.Types.ObjectId): Promise<void> {
  const common = { status: "active", eligibilityAudience: "all_customers", startsAt: new Date("2020-01-01T00:00:00.000Z"), endsAt: new Date("2099-01-01T00:00:00.000Z"), perCustomerUsageLimit: 1, createdBy: adminId, updatedBy: adminId };
  await Offer.updateOne({ _id: demoId("offer:demo-order-savings") }, { $setOnInsert: {
    ...common, _id: demoId("offer:demo-order-savings"), name: "Demo order savings", description: "Development offer for order savings", type: "order_discount", valueType: "percentage", value: 10,
  } }, { upsert: true });
  await Offer.updateOne({ _id: demoId("offer:demo-recharge-bonus") }, { $setOnInsert: {
    ...common, _id: demoId("offer:demo-recharge-bonus"), name: "Demo recharge bonus", description: "Development offer preview for wallet recharge", type: "recharge_bonus", valueType: "fixed_paise", value: 500,
  } }, { upsert: true });
}

async function ensureSubscriptions(consumers: Array<Record<string, any>>, products: Array<Record<string, any>>, firstDate: string) {
  const activeProducts = products.filter((product) => product.isActive);
  if (!activeProducts.length) throw new Error("At least one active demo product is required to seed subscriptions");
  for (const [index, consumer] of consumers.entries()) {
    const current = await Subscription.findOne({ userId: consumer._id, status: "active" }).lean();
    if (current) continue;
    const product = activeProducts[index % activeProducts.length];
    const subscriptionId = demoId(`subscription:${String(consumer._id)}`);
    const skippedDates = index === 0 ? [firstDate] : [];
    await Subscription.updateOne({ _id: subscriptionId }, { $setOnInsert: {
      _id: subscriptionId, userId: consumer._id, productId: product._id, quantity: 1,
      frequency: "daily", startDate: firstDate, status: "active", pauseRanges: [], skippedDates, pendingChanges: [],
    } }, { upsert: true });
  }
}

async function ensureOpeningWallet(userId: mongoose.Types.ObjectId, openingAt: Date, session: mongoose.ClientSession): Promise<void> {
  const existing = await Wallet.findOne({ userId }).session(session).lean();
  if (existing) return;
  const wallet = await Wallet.findOneAndUpdate(
    { userId }, { $setOnInsert: { userId, balancePaise: DEMO_OPENING_BALANCE_PAISE } },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true, session },
  ).lean();
  if (!wallet) throw new Error("Demo wallet could not be initialized");
  await WalletTransaction.create([{
    userId, walletId: wallet._id, type: "admin_credit", amountPaise: DEMO_OPENING_BALANCE_PAISE,
    balanceDeltaPaise: DEMO_OPENING_BALANCE_PAISE, balanceAfterPaise: DEMO_OPENING_BALANCE_PAISE,
    reason: "Development seed opening wallet balance", idempotencyKey: SEED_LEDGER_KEY,
    createdAt: openingAt, updatedAt: openingAt,
  }], { session });
}

async function seedRun(date: string, current: SeedSettings, now: Date, demoConsumerIds: mongoose.Types.ObjectId[]): Promise<Record<string, any>> {
  const existing = await OrderGenerationRun.findOne({ businessDate: date }).lean();
  if (existing) {
    if (existing.status === "completed") {
      const completedItems = await OrderGenerationItem.countDocuments({ runId: existing._id, userId: { $in: demoConsumerIds }, status: "completed" });
      if (completedItems < demoConsumerIds.length) {
        await OrderGenerationRun.updateOne(
          { _id: existing._id, status: "completed" },
          { $set: { status: "running" }, $unset: { completedAt: 1 } },
        );
        return (await OrderGenerationRun.findById(existing._id).lean()) ?? existing;
      }
    }
    return existing;
  }
  const event = await BusinessCutoffEvent.findOne({ deliveryDate: date }).lean();
  let settings = current;
  if (event) {
    const revision = await SettingsRevision.findOne({ revision: event.settingsRevision }).lean();
    if (revision) settings = {
      revision: revision.revision,
      cutoffAt: event.cutoffAt,
      settingsSnapshot: { subscriptionCutoff: revision.subscriptionCutoff, riderLockout: revision.riderLockout, timezone: revision.timezone },
    };
  } else {
    const cutoffDate = addBusinessDays(date, -1);
    const cutoffAt = instantAtBusinessTime(cutoffDate, current.settingsSnapshot.subscriptionCutoff, current.settingsSnapshot.timezone);
    const revision = await SettingsRevision.findOne({ effectiveAt: { $lte: cutoffAt } }).sort({ effectiveAt: -1 }).lean();
    if (revision) settings = {
      revision: revision.revision, cutoffAt,
      settingsSnapshot: { subscriptionCutoff: revision.subscriptionCutoff, riderLockout: revision.riderLockout, timezone: revision.timezone },
    };
    else settings = { ...current, cutoffAt };
  }
  const completedAt = date < businessTimeAt(now, settings.settingsSnapshot.timezone).date
    ? instantAtBusinessTime(date, "07:00", settings.settingsSnapshot.timezone)
    : now;
  try {
    return (await OrderGenerationRun.findOneAndUpdate({ businessDate: date }, { $setOnInsert: {
      businessDate: date, cutoffAt: settings.cutoffAt, settingsRevision: settings.revision,
      settingsSnapshot: settings.settingsSnapshot, status: "running", attemptCount: 1, attemptsInCycle: 1,
      retryCycle: 0, completedAt, createdAt: settings.cutoffAt,
    } }, { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }).lean())!;
  } catch (error) {
    if (!duplicateKey(error)) throw error;
    const run = await OrderGenerationRun.findOne({ businessDate: date }).lean();
    if (!run) throw error;
    return run;
  }
}

function demoDeliveryInstant(date: string, settings: SeedSettings["settingsSnapshot"]): Date {
  const [hours, minutes] = settings.riderLockout.split(":").map(Number);
  const lockoutMinutes = hours * 60 + minutes;
  if (lockoutMinutes === 0) return instantAtBusinessTime(addBusinessDays(date, -1), "23:59", settings.timezone);
  const demoMinute = Math.min(5 * 60 + 45, lockoutMinutes - 1);
  const time = `${String(Math.floor(demoMinute / 60)).padStart(2, "0")}:${String(demoMinute % 60).padStart(2, "0")}`;
  return instantAtBusinessTime(date, time, settings.timezone);
}

async function processCustomerDate(
  consumer: Record<string, any>,
  subscriptions: Array<Record<string, any>>,
  run: Record<string, any>,
  date: string,
  today: string,
  consumerIndex: number,
  walletBalance: number,
  walletId: mongoose.Types.ObjectId,
  activeProducts: Map<string, Record<string, any>>,
  route: Record<string, any> | null,
  rider: Record<string, any> | null,
  existingItems: Map<string, Record<string, any>>,
  existingOrders: Map<string, Record<string, any>>,
  session: mongoose.ClientSession,
): Promise<number> {
      const existingItem = existingItems.get(date);
      const existingOrder = existingOrders.get(date);
      if (existingItem?.status === "completed" && (!existingOrder || existingItem.orderId)) return 0;
      if (existingOrder) {
        if (!existingItem) {
          await OrderGenerationItem.create([{
            runId: run._id, userId: consumer._id, status: "completed", snapshotReady: true, orderId: existingOrder._id,
            subscriptionResults: [], addOnResults: [], completedAt: existingOrder.createdAt,
          }], { session });
        } else if (existingItem.status !== "completed") {
          await OrderGenerationItem.updateOne({ _id: existingItem._id, status: existingItem.status }, { $set: {
            status: "completed", snapshotReady: true, orderId: existingOrder._id, completedAt: existingItem.completedAt ?? existingOrder.createdAt ?? new Date(),
          } }, { session });
        } else if (!existingItem.orderId) {
          await OrderGenerationItem.updateOne({ _id: existingItem._id, status: "completed", orderId: { $exists: false } }, { $set: { orderId: existingOrder._id } }, { session });
        }
        return 0;
      }
      if (existingItem?.status === "completed") return 0;

      const included: Array<Record<string, any>> = [];
      const results: Array<Record<string, any>> = [];
      for (const subscription of subscriptions) {
        const resolution = resolveSubscriptionForDate(subscription as unknown as SubscriptionScheduleSource, date);
        if (!resolution.scheduled) {
          results.push({ subscriptionId: subscription._id, productId: resolution.configuration.productId, outcome: "skipped", reason: resolution.skipReason });
          continue;
        }
        const product = activeProducts.get(String(resolution.configuration.productId));
        if (!product) {
          results.push({ subscriptionId: subscription._id, productId: resolution.configuration.productId, outcome: "skipped", reason: "product_unavailable" });
          continue;
        }
        const quantity = resolution.configuration.quantity;
        const lineTotalPaise = product.pricePaise * quantity;
        if (!Number.isSafeInteger(lineTotalPaise) || lineTotalPaise <= 0) throw new Error("Seeded order line total is invalid");
        const productSnapshot = {
          subscriptionId: subscription._id, productId: product._id, productName: product.name,
          productQuantity: product.quantity, productUnit: product.unit, subscriptionQuantity: quantity,
          unitPricePaise: product.pricePaise, lineTotalPaise,
        };
        included.push(productSnapshot);
        results.push({ subscriptionId: subscription._id, productId: product._id, outcome: "included", productSnapshot });
      }

      const walletEligible = walletBalance > 0;
      if (included.length && !walletEligible) {
        for (const result of results) {
          if (result.outcome === "included") { result.outcome = "skipped"; result.reason = "wallet_ineligible"; delete result.productSnapshot; }
        }
        included.length = 0;
      }

      if (!included.length) {
        await OrderGenerationItem.updateOne({ runId: run._id, userId: consumer._id }, { $set: {
          status: "completed", snapshotReady: true, walletBalancePaiseAtCutoff: walletBalance,
          walletEligibleAtCutoff: walletEligible, subscriptionResults: results, addOnResults: [], completedAt: run.completedAt ?? new Date(),
        }, $setOnInsert: { runId: run._id, userId: consumer._id } }, { upsert: true, session, setDefaultsOnInsert: true });
        return 0;
      }

      const subtotalAmountPaise = included.reduce((sum, line) => sum + line.lineTotalPaise, 0);
      if (!Number.isSafeInteger(subtotalAmountPaise) || subtotalAmountPaise <= 0) throw new Error("Seeded order subtotal is invalid");
      const deliveryTime = date === today ? undefined : demoDeliveryInstant(date, run.settingsSnapshot);
      const shouldNotDeliver = date !== today && consumerIndex % 9 === 0 && date !== addBusinessDays(today, -7);
      const orderDoc = {
        userId: consumer._id, deliveryDate: date, generationRunId: run._id, items: included,
        subtotalAmountPaise, discountAmountPaise: 0, totalAmountPaise: subtotalAmountPaise,
        status: "scheduled", deliveryStatus: date === today ? "open" : shouldNotDeliver ? "not_delivered" : "delivered",
        ...(shouldNotDeliver ? { notDeliveredReason: "customer unavailable" } : {}),
        ...(deliveryTime && !shouldNotDeliver ? { deliveredAt: deliveryTime } : {}),
        ...(route && rider ? { assignedRouteId: route._id, assignedRiderId: rider._id, routeName: route.name, routeStopOrder: consumer.routeStopOrder } : {}),
        ...(deliveryTime ? { createdAt: run.cutoffAt, updatedAt: deliveryTime } : { createdAt: new Date(run.cutoffAt.getTime() + 60_000) }),
      };
      const [order] = await Order.create([orderDoc], { session });
      if (deliveryTime) {
        const actionAt = deliveryTime;
        await DeliveryAction.create([{
          orderId: order._id, ...(rider ? { riderId: rider._id } : {}), source: rider ? "rider" : "system",
          outcome: shouldNotDeliver ? "not_delivered" : "delivered", ...(shouldNotDeliver ? { reason: "customer unavailable" } : {}),
          status: "accepted", idempotencyKey: `seed:${String(order._id)}`, serverReceivedAt: actionAt,
          effectiveAt: actionAt, processedAt: actionAt, createdAt: actionAt, updatedAt: actionAt,
        }], { session });
        if (!shouldNotDeliver) {
          const debited = await Wallet.findOneAndUpdate(
            { _id: walletId, balancePaise: { $gte: Number.MIN_SAFE_INTEGER + subtotalAmountPaise, $lte: Number.MAX_SAFE_INTEGER } },
            { $inc: { balancePaise: -subtotalAmountPaise } }, { returnDocument: "after", session },
          ).lean();
          if (!debited) throw new Error("Demo delivery debit exceeds safe wallet limits");
          await WalletTransaction.create([{
            userId: consumer._id, walletId: debited._id, orderId: order._id, type: "delivery_debit",
            amountPaise: subtotalAmountPaise, balanceDeltaPaise: -subtotalAmountPaise, balanceAfterPaise: debited.balancePaise,
            reason: `Successful seeded delivery for order ${String(order._id)}`, idempotencyKey: `delivery:${String(order._id)}`,
            createdAt: actionAt, updatedAt: actionAt,
          }], { session });
        }
      }
      await OrderGenerationItem.updateOne({ runId: run._id, userId: consumer._id }, { $set: {
        status: "completed", snapshotReady: true, walletBalancePaiseAtCutoff: walletBalance,
        walletEligibleAtCutoff: walletEligible, orderId: order._id, subscriptionResults: results, addOnResults: [],
        completedAt: run.completedAt ?? new Date(),
      }, $setOnInsert: { runId: run._id, userId: consumer._id } }, { upsert: true, session, setDefaultsOnInsert: true });
      return deliveryTime && !shouldNotDeliver ? subtotalAmountPaise : 0;
}

/** Seeds coherent demonstration subscriptions, wallet ledger, generated orders and delivery history. */
export async function seedOperationalData(now = new Date()): Promise<void> {
  const phonePattern = /^900000\d{4}$/;
  const consumers = await User.find({ phone: phonePattern, role: "consumer", isActive: true, $nor: [{ phone: DEMO_NO_SUBSCRIPTION_PHONE }] }).sort({ phone: 1 }).lean();
  if (consumers.length < 20) throw new Error(`Expected at least 20 active demo consumers; found ${consumers.length}`);
  const noSubscriptionConsumer = await User.findOne({ phone: DEMO_NO_SUBSCRIPTION_PHONE, role: "consumer", isActive: true }).select("_id").lean();
  if (noSubscriptionConsumer) {
    await Subscription.deleteOne({
      _id: demoId(`subscription:${String(noSubscriptionConsumer._id)}`),
      userId: noSubscriptionConsumer._id,
    });
  }
  const admin = await User.findOne({ phone: "9220000001", role: "admin", isActive: true }).lean();
  if (!admin) throw new Error("Active demo Admin is required for seed data");
  const productDocs = await Product.find().sort({ _id: 1 }).lean();
  if (productDocs.length < 6) throw new Error(`Expected at least 6 products; found ${productDocs.length}`);
  const business = await getActiveBusinessSettings(now);
  const currentContext = await getGenerationCutoffContext(now);
  const today = business.lastBusinessDate;
  const firstDate = addBusinessDays(today, -7);
  await ensureSubscriptions(consumers, productDocs, firstDate);
  await ensureDemoOffers(admin._id);
  const currentSettings: SeedSettings = {
    revision: currentContext.settingsRevision, cutoffAt: currentContext.cutoffAt,
    settingsSnapshot: currentContext.settingsSnapshot,
  };
  const openingAt = instantAtBusinessTime(addBusinessDays(firstDate, -1), "00:01", currentSettings.settingsSnapshot.timezone);
  const activeProducts = new Map(productDocs.filter((product) => product.isActive).map((product) => [String(product._id), product]));
  const routes = await RiderRoute.find({ isActive: true }).lean();
  const routeById = new Map(routes.map((route) => [String(route._id), route]));
  const activeRiders = await User.find({ _id: { $in: routes.map((route) => route.riderId) }, role: "rider", isActive: true }).lean();
  const riderById = new Map(activeRiders.map((rider) => [String(rider._id), rider]));
  const subscriptionsByUser = new Map<string, Array<Record<string, any>>>();
  for (const consumer of consumers) {
    const subscriptions = await Subscription.find({ userId: consumer._id, status: "active" }).lean();
    subscriptionsByUser.set(String(consumer._id), subscriptions);
  }
  const runsByDate = new Map<string, Record<string, any>>();
  for (let offset = -7; offset <= 0; offset += 1) {
    const date = addBusinessDays(today, offset);
    runsByDate.set(date, await seedRun(date, currentSettings, now, consumers.map((consumer) => consumer._id)));
  }
  for (const [consumerIndex, consumer] of consumers.entries()) {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        await ensureOpeningWallet(consumer._id, openingAt, session);
        const wallet = await Wallet.findOne({ userId: consumer._id }).session(session).lean();
        if (!wallet) throw new Error("Demo wallet could not be loaded after initialization");
        const ledgerRows = await WalletTransaction.find({ userId: consumer._id }).select("createdAt balanceDeltaPaise").session(session).lean();
        const userRunIds = [...runsByDate.values()].map((run) => run._id);
        const items = await OrderGenerationItem.find({ runId: { $in: userRunIds }, userId: consumer._id }).session(session).lean();
        const dateByRunId = new Map([...runsByDate.entries()].map(([date, run]) => [String(run._id), date]));
        const existingItems = new Map(items.map((item) => [dateByRunId.get(String(item.runId)) ?? "", item]));
        const orders = await Order.find({ userId: consumer._id, deliveryDate: { $in: [...runsByDate.keys()] } }).session(session).lean();
        const existingOrders = new Map(orders.map((order) => [order.deliveryDate, order]));
        const routeCandidate = consumer.assignedRouteId ? routeById.get(String(consumer.assignedRouteId)) ?? null : null;
        const assignedRoute = routeCandidate && String(routeCandidate.riderId) === String(consumer.assignedRiderId) ? routeCandidate : null;
        const rider = assignedRoute ? riderById.get(String(assignedRoute.riderId)) ?? null : null;
        let newlySeededDebits = 0;
        for (let offset = -7; offset <= 0; offset += 1) {
          const date = addBusinessDays(today, offset);
          const run = runsByDate.get(date);
          if (!run) throw new Error(`Generation run for ${date} was not initialized`);
          const balanceAtCutoff = ledgerRows
            .filter((entry) => entry.createdAt.getTime() <= run.cutoffAt.getTime())
            .reduce((balance, entry) => balance + entry.balanceDeltaPaise, 0) - newlySeededDebits;
          if (!Number.isSafeInteger(balanceAtCutoff)) throw new Error(`Demo wallet ledger for ${String(consumer._id)} is not a safe integer`);
          newlySeededDebits += await processCustomerDate(
            consumer, subscriptionsByUser.get(String(consumer._id)) ?? [], run, date, today, consumerIndex,
            balanceAtCutoff, wallet._id, activeProducts, assignedRoute, rider, existingItems, existingOrders, session,
          );
        }
        await reconcileCustomerStreak(consumer._id, session);
      });
    } finally { await session.endSession(); }
  }
  for (const run of runsByDate.values()) {
    const completedItems = await OrderGenerationItem.countDocuments({
      runId: run._id, userId: { $in: consumers.map((consumer) => consumer._id) }, status: "completed",
    });
    if (completedItems < consumers.length) {
      throw new Error(`Seed generation run ${run.businessDate} has incomplete demo customer work (${completedItems}/${consumers.length})`);
    }
    await OrderGenerationRun.updateOne({ _id: run._id, status: "running" }, { $set: { status: "completed", completedAt: run.completedAt ?? now } });
  }
  if (!await RewardConfiguration.exists({ _id: "default" })) throw new Error("Default reward configuration is required for streak seeding");
}
