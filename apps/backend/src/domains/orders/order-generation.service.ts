import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import {
  API_ERROR_CODES,
  type OrderGenerationItemOutcome,
  type OrderGenerationSkipReason,
} from "@worli-dairy/shared";
import { AppError } from "../../middleware/error-handler";
import { addBusinessDays, businessTimeAt, instantAtBusinessTime } from "../../utils/business-time";
import { Product } from "../products/product.model";
import { getGenerationCutoffContext } from "../settings/business-calendar.service";
import { Subscription } from "../subscriptions/subscription.model";
import { resolveSubscriptionForDate, type SubscriptionScheduleSource } from "../subscriptions/subscription-schedule";
import { User } from "../users/user.model";
import { RiderRoute } from "../routes/rider-route.model";
import { WalletTransaction } from "../wallet/wallet.model";
import { recordOfferRedemption, selectBestOrderOffer } from "../offers/offer.service";
import { Order, type OrderLineSnapshot } from "./order.model";
import { OrderGenerationItem, OrderGenerationRun } from "./order-generation.model";
import { AddOn } from "./add-on.model";

const MAX_ATTEMPTS_PER_CYCLE = 3;
const RETRY_BACKOFF_MS = [1_000, 5_000] as const;
const RUN_LEASE_MS = 5 * 60 * 1_000;
const LEASE_HEARTBEAT_INTERVAL_MS = Math.floor(RUN_LEASE_MS / 3);

type GenerationContext = { deliveryDate: string; cutoffAt: Date };
type GenerationRunContext = GenerationContext & {
  settingsRevision: number;
  settingsSnapshot: { subscriptionCutoff: string; riderLockout: string; timezone: string };
};
type RunOutcome = { run: unknown; acquired: boolean };
type ClaimedGenerationRun = {
  _id: mongoose.Types.ObjectId;
  businessDate: string;
  cutoffAt: Date;
  status: string;
  attemptCount: number;
  attemptsInCycle: number;
  retryCycle: number;
  leaseToken?: string;
  leaseUntil?: Date | null;
};

type SubscriptionResult = {
  subscriptionId: mongoose.Types.ObjectId;
  productId?: mongoose.Types.ObjectId;
  outcome: OrderGenerationItemOutcome;
  reason?: OrderGenerationSkipReason;
  productSnapshot?: {
    subscriptionId: mongoose.Types.ObjectId;
    productId: mongoose.Types.ObjectId;
    productName: string;
    productQuantity: number;
    productUnit: string;
    subscriptionQuantity: number;
    unitPricePaise: number;
    lineTotalPaise: number;
  };
};
type AddOnSnapshotResult = {
  addOnId: mongoose.Types.ObjectId;
  productId: mongoose.Types.ObjectId;
  outcome: "included" | "skipped";
  reason?: "product_unavailable" | "wallet_ineligible";
  productSnapshot?: OrderLineSnapshot;
};

type CustomerSnapshot = {
  subscriptionResults: SubscriptionResult[];
  addOnResults: AddOnSnapshotResult[];
  walletBalancePaiseAtCutoff?: number;
  walletEligibleAtCutoff?: boolean;
};

class GenerationDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GenerationDataError";
  }
}

class LeaseLostError extends Error {
  constructor() {
    super("Order generation lease is no longer owned by this worker");
    this.name = "LeaseLostError";
  }
}

export class GenerationLease {
  // Serialize heartbeat writes with fenced transactions so they cannot conflict on the run document.
  private queue: Promise<void> = Promise.resolve();
  private stopped = false;
  private lost = false;
  private heartbeatTask?: Promise<void>;
  private heartbeatTimer?: ReturnType<typeof setTimeout>;
  private wakeHeartbeat?: () => void;

  constructor(private readonly runId: mongoose.Types.ObjectId, private readonly token: string) {}

  start(): void {
    this.heartbeatTask = (async () => {
      while (!this.stopped) {
        await new Promise<void>((resolve) => {
          this.wakeHeartbeat = resolve;
          this.heartbeatTimer = setTimeout(resolve, LEASE_HEARTBEAT_INTERVAL_MS);
        });
        this.heartbeatTimer = undefined;
        this.wakeHeartbeat = undefined;
        if (this.stopped) return;
        try {
          await this.exclusive(async () => {
            const now = new Date();
            const renewed = await OrderGenerationRun.findOneAndUpdate(
              { _id: this.runId, status: "running", leaseToken: this.token, leaseUntil: { $gt: now } },
              { $set: { leaseUntil: new Date(now.getTime() + RUN_LEASE_MS) } },
              { returnDocument: "after" },
            ).lean();
            if (!renewed) throw new LeaseLostError();
          });
        } catch {
          this.lost = true;
          return;
        }
      }
    })();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.heartbeatTimer) clearTimeout(this.heartbeatTimer);
    this.wakeHeartbeat?.();
    await this.heartbeatTask;
  }

  async withFencedTransaction<T>(operation: (session: mongoose.ClientSession) => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      const session = await mongoose.startSession();
      try {
        return await session.withTransaction(async () => {
          const now = new Date();
          const owned = await OrderGenerationRun.findOneAndUpdate(
            { _id: this.runId, status: "running", leaseToken: this.token, leaseUntil: { $gt: now } },
            { $set: { leaseUntil: new Date(now.getTime() + RUN_LEASE_MS) } },
            { returnDocument: "after", session },
          ).lean();
          if (!owned) throw new LeaseLostError();
          return operation(session);
        }) as T;
      } finally {
        await session.endSession();
      }
    });
  }

  async incrementAttempt(): Promise<Record<string, any> | null> {
    return this.exclusive(async () => {
      const now = new Date();
      return OrderGenerationRun.findOneAndUpdate(
        { _id: this.runId, status: "running", leaseToken: this.token, leaseUntil: { $gt: now } },
        {
          $inc: { attemptCount: 1, attemptsInCycle: 1 },
          $set: { lastAttemptAt: now, leaseUntil: new Date(now.getTime() + RUN_LEASE_MS) },
        },
        { returnDocument: "after" },
      ).lean();
    });
  }

  async finish(set: Record<string, unknown>): Promise<Record<string, any>> {
    return this.withFencedTransaction(async (session) => {
      const run = await OrderGenerationRun.findOneAndUpdate(
        { _id: this.runId, status: "running", leaseToken: this.token, leaseUntil: { $gt: new Date() } },
        { $set: set, $unset: { leaseToken: 1, leaseUntil: 1 } },
        { returnDocument: "after", session },
      ).lean();
      if (!run) throw new LeaseLostError();
      return run;
    });
  }

  private async exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.queue;
    let release!: () => void;
    this.queue = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try {
      if (this.lost) throw new LeaseLostError();
      return await operation();
    } catch (error) {
      if (error instanceof LeaseLostError) this.lost = true;
      throw error;
    } finally {
      release();
    }
  }
}

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

function hasErrorLabel(error: unknown, label: string): boolean {
  return typeof error === "object" && error !== null && "hasErrorLabel" in error
    && typeof error.hasErrorLabel === "function" && error.hasErrorLabel(label);
}

function isTransientError(error: unknown): boolean {
  if (hasErrorLabel(error, "TransientTransactionError") || hasErrorLabel(error, "UnknownTransactionCommitResult")) return true;
  if (typeof error !== "object" || error === null || !("name" in error)) return false;
  return ["MongoNetworkError", "MongoNetworkTimeoutError", "MongoServerSelectionError", "MongooseServerSelectionError"]
    .includes(String(error.name));
}

function failureMessage(error: unknown): string {
  if (error instanceof AppError) return error.message;
  if (error instanceof mongoose.Error.ValidationError || error instanceof mongoose.Error.CastError || error instanceof RangeError || error instanceof GenerationDataError) {
    return error.message;
  }
  return "An unexpected error interrupted order generation";
}

function errorSummary(errors: readonly unknown[]): string {
  const message = errors.map(failureMessage).filter(Boolean).join("; ");
  return message.slice(0, 1_000) || "Order generation requires Admin attention";
}

export function generationContextAt(now: Date, cutoff: string, timezone: string): GenerationContext {
  const local = businessTimeAt(now, timezone);
  const deliveryDate = addBusinessDays(local.date, local.time < cutoff ? 0 : 1);
  const cutoffDate = addBusinessDays(deliveryDate, -1);
  const cutoffAt = instantAtBusinessTime(cutoffDate, cutoff, timezone);
  if (now.getTime() < cutoffAt.getTime()) {
    throw new AppError(409, API_ERROR_CODES.ORDER_GENERATION_NOT_DUE, "Order generation is not due yet");
  }
  return { deliveryDate, cutoffAt };
}

export function generationCutoffHasPassed(now: Date, context: GenerationRunContext): boolean {
  const eventLocalDate = businessTimeAt(context.cutoffAt, context.settingsSnapshot.timezone).date;
  const currentLocal = businessTimeAt(now, context.settingsSnapshot.timezone);
  if (currentLocal.date !== eventLocalDate) return false;
  const currentCutoff = instantAtBusinessTime(currentLocal.date, context.settingsSnapshot.subscriptionCutoff, context.settingsSnapshot.timezone);
  return now.getTime() >= currentCutoff.getTime();
}

export function assertBackfillEligible(
  deliveryDate: string,
  now: Date,
  context: GenerationRunContext,
  runExists: boolean,
): void {
  const reject = () => {
    throw new AppError(409, API_ERROR_CODES.ORDER_GENERATION_BACKFILL_NOT_ALLOWED, "The requested delivery date is not eligible for backfill");
  };
  if (deliveryDate !== context.deliveryDate || context.cutoffAt.getTime() > now.getTime() || runExists) reject();
  const lockoutAt = instantAtBusinessTime(deliveryDate, context.settingsSnapshot.riderLockout, context.settingsSnapshot.timezone);
  if (now.getTime() >= lockoutAt.getTime()) reject();
}

async function findOrCreateRun(context: GenerationRunContext) {
  try {
    return await OrderGenerationRun.findOneAndUpdate(
      { businessDate: context.deliveryDate },
      { $setOnInsert: {
        businessDate: context.deliveryDate,
        cutoffAt: context.cutoffAt,
        settingsRevision: context.settingsRevision,
        settingsSnapshot: context.settingsSnapshot,
        status: "running",
        attemptCount: 0,
        attemptsInCycle: 0,
        retryCycle: 0,
      } },
      { upsert: true, returnDocument: "after", setDefaultsOnInsert: true },
    ).lean();
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    const existing = await OrderGenerationRun.findOne({ businessDate: context.deliveryDate }).lean();
    if (!existing) throw error;
    return existing;
  }
}

async function createBackfillRun(context: GenerationRunContext) {
  try {
    return (await OrderGenerationRun.create({
      businessDate: context.deliveryDate,
      cutoffAt: context.cutoffAt,
      settingsRevision: context.settingsRevision,
      settingsSnapshot: context.settingsSnapshot,
      status: "running",
      attemptCount: 0,
      attemptsInCycle: 0,
      retryCycle: 0,
    })).toObject();
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError(409, API_ERROR_CODES.ORDER_GENERATION_BACKFILL_NOT_ALLOWED, "A generation run already exists for this delivery date");
    }
    throw error;
  }
}

async function claimRun(run: { _id: mongoose.Types.ObjectId; status: string }, now: Date) {
  if (run.status !== "running") return null;
  const leaseToken = randomUUID();
  const claimed = await OrderGenerationRun.findOneAndUpdate(
    {
      _id: run._id,
      status: "running",
      $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: null }, { leaseUntil: { $lte: now } }],
    },
    { $set: { leaseToken, leaseUntil: new Date(now.getTime() + RUN_LEASE_MS) } },
    { returnDocument: "after" },
  ).lean();
  return claimed ? { run: claimed, leaseToken } : null;
}

async function cutoffWalletBalance(userId: mongoose.Types.ObjectId, cutoffAt: Date): Promise<number> {
  const [result] = await WalletTransaction.aggregate([
    { $match: { userId, createdAt: { $lte: cutoffAt } } },
    { $group: { _id: null, balancePaise: { $sum: "$balanceDeltaPaise" } } },
  ]);
  const balancePaise = result?.balancePaise ?? 0;
  if (!Number.isSafeInteger(balancePaise)) throw new GenerationDataError("Wallet ledger balance is not a safe integer");
  return balancePaise;
}

async function buildCustomerSnapshot(
  userId: mongoose.Types.ObjectId,
  subscriptions: Array<Record<string, any>>,
  addOns: Array<Record<string, any>>,
  deliveryDate: string,
  cutoffAt: Date,
): Promise<CustomerSnapshot> {
  const resolved = subscriptions.map((subscription) => ({
    subscription,
    resolution: resolveSubscriptionForDate(subscription as unknown as SubscriptionScheduleSource, deliveryDate),
  }));
  const scheduled = resolved.filter(({ resolution }) => resolution.scheduled);
  const productIds = [...new Set([
    ...scheduled.map(({ resolution }) => String(resolution.configuration.productId)),
    ...addOns.map((addOn) => String(addOn.productId)),
  ])];
  const products = productIds.length
    ? await Product.find({ _id: { $in: productIds }, isActive: true }).lean()
    : [];
  const activeProducts = new Map(products.map((product) => [String(product._id), product]));

  const subscriptionResults: SubscriptionResult[] = resolved.map(({ subscription, resolution }) => {
    const subscriptionId = subscription._id as mongoose.Types.ObjectId;
    const productId = resolution.configuration.productId as mongoose.Types.ObjectId;
    if (!resolution.scheduled) {
      return { subscriptionId, productId, outcome: "skipped", reason: resolution.skipReason };
    }

    const product = activeProducts.get(String(productId));
    if (!product) return { subscriptionId, productId, outcome: "skipped", reason: "product_unavailable" };

    const subscriptionQuantity = resolution.configuration.quantity;
    const lineTotalPaise = product.pricePaise * subscriptionQuantity;
    if (!Number.isSafeInteger(lineTotalPaise) || lineTotalPaise <= 0) {
      throw new GenerationDataError("Subscription order line total is not a safe positive integer");
    }
    return {
      subscriptionId,
      productId,
      outcome: "included",
      productSnapshot: {
        subscriptionId,
        productId,
        productName: product.name,
        productQuantity: product.quantity,
        productUnit: product.unit,
        subscriptionQuantity,
        unitPricePaise: product.pricePaise,
        lineTotalPaise,
      },
    };
  });

  const hasOrderLines = subscriptionResults.some(({ outcome }) => outcome === "included");
  const addOnResults: AddOnSnapshotResult[] = addOns.map((addOn) => {
    const productId = addOn.productId as mongoose.Types.ObjectId;
    const product = activeProducts.get(String(productId));
    if (!product) return { addOnId: addOn._id as mongoose.Types.ObjectId, productId, outcome: "skipped" as const, reason: "product_unavailable" as const };
    const lineTotalPaise = product.pricePaise * addOn.quantity;
    if (!Number.isSafeInteger(lineTotalPaise) || lineTotalPaise <= 0) throw new GenerationDataError("Add-on order line total is not a safe positive integer");
    return {
      addOnId: addOn._id as mongoose.Types.ObjectId,
      productId,
      outcome: "included" as const,
      productSnapshot: {
        addOnId: addOn._id as mongoose.Types.ObjectId,
        productId,
        productName: product.name,
        productQuantity: product.quantity,
        productUnit: product.unit,
        subscriptionQuantity: addOn.quantity,
        unitPricePaise: product.pricePaise,
        lineTotalPaise,
      },
    };
  });
  if (!hasOrderLines && !addOnResults.some(({ outcome }) => outcome === "included")) return { subscriptionResults, addOnResults };

  const walletBalancePaiseAtCutoff = await cutoffWalletBalance(userId, cutoffAt);
  const walletEligibleAtCutoff = walletBalancePaiseAtCutoff > 0;
  if (!walletEligibleAtCutoff) {
    for (const result of subscriptionResults) {
      if (result.outcome === "included") {
        result.outcome = "skipped";
        result.reason = "wallet_ineligible";
      }
    }
    for (const result of addOnResults) {
      if (result.outcome === "included") {
        result.outcome = "skipped";
        result.reason = "wallet_ineligible";
        delete result.productSnapshot;
      }
    }
  }
  return { subscriptionResults, addOnResults, walletBalancePaiseAtCutoff, walletEligibleAtCutoff };
}

async function getOrCreateItem(
  runId: mongoose.Types.ObjectId,
  userId: mongoose.Types.ObjectId,
  lease: GenerationLease,
) {
  try {
    return await lease.withFencedTransaction(async (session) => OrderGenerationItem.findOneAndUpdate(
        { runId, userId },
        { $setOnInsert: { runId, userId, status: "pending", snapshotReady: false } },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true, session },
      ).lean());
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    const existing = await OrderGenerationItem.findOne({ runId, userId }).lean();
    if (!existing) throw error;
    return existing;
  }
}

async function persistItemSnapshot(
  runId: mongoose.Types.ObjectId,
  itemId: mongoose.Types.ObjectId,
  snapshot: CustomerSnapshot,
  lease: GenerationLease,
) {
  return lease.withFencedTransaction(async (session) => {
    await OrderGenerationItem.updateOne(
      { _id: itemId, runId, status: "pending", snapshotReady: false },
      { $set: { ...snapshot, snapshotReady: true } },
      { session },
    );
    return OrderGenerationItem.findById(itemId).session(session).lean();
  });
}

async function completeWithoutOrder(
  runId: mongoose.Types.ObjectId,
  itemId: mongoose.Types.ObjectId,
  lease: GenerationLease,
): Promise<void> {
  await lease.withFencedTransaction(async (session) => {
    await OrderGenerationItem.updateOne(
      { _id: itemId, runId, status: "pending", snapshotReady: true },
      { $set: { status: "completed", completedAt: new Date() } },
      { session },
    );
    const skippedAddOns = (await OrderGenerationItem.findById(itemId).select("addOnResults").session(session).lean())?.addOnResults ?? [];
    for (const result of skippedAddOns as Array<{ addOnId: mongoose.Types.ObjectId; reason?: string }>) {
      await AddOn.updateOne({ _id: result.addOnId, status: "pending" }, { $set: { status: result.reason ?? "product_unavailable" } }, { session });
    }
  });
}

async function createOrderAndCompleteItem(
  item: Record<string, any>,
  deliveryDate: string,
  runId: mongoose.Types.ObjectId,
  lease: GenerationLease,
): Promise<void> {
  const reconcileAddOns = async (session: mongoose.ClientSession, order: { _id: mongoose.Types.ObjectId; items: Array<{ addOnId?: unknown }> }) => {
    const includedAddOns = (item.addOnResults ?? []) as Array<{ addOnId: mongoose.Types.ObjectId; outcome: string; reason?: string }>;
    for (const result of includedAddOns) {
      if (result.outcome === "included" && !order.items.some((line) => String(line.addOnId) === String(result.addOnId))) {
        throw new GenerationDataError(`Existing order ${String(order._id)} does not contain expected add-on ${String(result.addOnId)}`);
      }
    }
    for (const result of includedAddOns) {
      await AddOn.updateOne(
        { _id: result.addOnId, status: "pending" },
        {
          $set: {
            status: result.outcome === "included" ? "included" : result.reason ?? "product_unavailable",
            ...(result.outcome === "included" ? { orderId: order._id } : {}),
          },
        },
        { session },
      );
    }
  };
  if ((item.addOnResults ?? []).some((result: { outcome: string; productSnapshot?: unknown }) => result.outcome === "included" && !result.productSnapshot)) {
    throw new GenerationDataError("An included add-on is missing its order-line snapshot");
  }
  const lineItems: OrderLineSnapshot[] = item.subscriptionResults
    .filter((result: SubscriptionResult) => result.outcome === "included" && result.productSnapshot)
    .map((result: SubscriptionResult) => result.productSnapshot);
  const addOnLineItems = (item.addOnResults ?? [])
    .filter((result: any) => result.outcome === "included" && result.productSnapshot)
    .map((result: any) => result.productSnapshot);
  lineItems.push(...addOnLineItems);
  if (lineItems.length === 0) return completeWithoutOrder(runId, item._id, lease);

  const subtotalAmountPaise = lineItems.reduce((total, line) => total + line.lineTotalPaise, 0);
  if (!Number.isSafeInteger(subtotalAmountPaise) || subtotalAmountPaise <= 0) {
    throw new GenerationDataError("Order total is not a safe positive integer");
  }

  const proposedOrderId = new mongoose.Types.ObjectId();
  try {
    for (let eligibilityRetry = 0; eligibilityRetry < 3; eligibilityRetry += 1) {
      try {
        await lease.withFencedTransaction(async (session) => {
          const currentItem = await OrderGenerationItem.findOne({
            _id: item._id,
            runId,
            status: "pending",
            snapshotReady: true,
          }).session(session).lean();
          if (!currentItem) return;

          const existingOrder = await Order.findOne({ userId: item.userId, deliveryDate }).session(session).lean();
          if (existingOrder) {
            await reconcileAddOns(session, existingOrder);
            await OrderGenerationItem.updateOne(
              { _id: item._id, status: "pending" },
              { $set: { status: "completed", orderId: existingOrder._id, completedAt: new Date() } },
              { session },
            );
            return;
          }

          const consumer = await User.findById(item.userId).select("assignedRiderId assignedRouteId routeStopOrder").session(session).lean();
          let riderId = consumer?.assignedRiderId;
          let route: Record<string, any> | null = null;
          if (consumer?.assignedRouteId) {
            route = await RiderRoute.findOne({ _id: consumer.assignedRouteId, riderId, isActive: true }).session(session).lean();
            if (!route) riderId = undefined;
          }
          if (riderId) {
            const rider = await User.findOne({ _id: riderId, role: "rider", isActive: true }).select("_id").session(session).lean();
            if (!rider) riderId = undefined;
          }

          const redemptionTime = new Date();
          const candidate = await selectBestOrderOffer(
            new mongoose.Types.ObjectId(String(item.userId)),
            proposedOrderId,
            subtotalAmountPaise,
            session,
            redemptionTime,
          );
          let discountAmountPaise = 0;
          let offerRedemptionId: mongoose.Types.ObjectId | undefined;
          if (candidate) {
            const redemption = await recordOfferRedemption({
              ...candidate,
              userId: String(item.userId),
              transactionType: "order",
              transactionId: proposedOrderId,
            }, session, redemptionTime);
            discountAmountPaise = redemption.redemption.snapshot.appliedAmountPaise;
            offerRedemptionId = redemption.redemption._id;
          }
          const totalAmountPaise = subtotalAmountPaise - discountAmountPaise;
          if (!Number.isSafeInteger(totalAmountPaise) || totalAmountPaise < 0) {
            throw new GenerationDataError("Discounted order total is outside the supported safe integer range");
          }

          const [order] = await Order.create([{
            _id: proposedOrderId,
            userId: item.userId,
            deliveryDate,
            generationRunId: runId,
            items: lineItems,
            subtotalAmountPaise,
            discountAmountPaise,
            totalAmountPaise,
            ...(offerRedemptionId ? { offerRedemptionId } : {}),
            status: "scheduled",
            deliveryStatus: "open",
            ...(riderId ? { assignedRiderId: riderId } : {}),
            ...(route && riderId ? {
              assignedRouteId: route._id,
              routeName: route.name,
              ...(consumer?.routeStopOrder !== undefined ? { routeStopOrder: consumer.routeStopOrder } : {}),
            } : {}),
          }], { session });
          await reconcileAddOns(session, order);
          const completion = await OrderGenerationItem.updateOne(
            { _id: item._id, runId, status: "pending", snapshotReady: true },
            { $set: { status: "completed", orderId: order._id, completedAt: new Date() } },
            { session },
          );
          if (completion.modifiedCount !== 1) throw new Error("Generation result changed while creating the order");
        });
        return;
      } catch (error) {
        const retryableOfferRace = error instanceof AppError
          && (error.code === API_ERROR_CODES.OFFER_USAGE_LIMIT_REACHED
            || error.code === API_ERROR_CODES.OFFER_NEW_SUBSCRIBER_ALREADY_USED);
        if (!retryableOfferRace || eligibilityRetry === 2) throw error;
      }
    }
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      const completedItem = await OrderGenerationItem.findOne({ _id: item._id, status: "completed" }).lean();
      if (completedItem) return;

      const existingOrder = await Order.findOne({ userId: item.userId, deliveryDate }).lean();
      if (existingOrder) {
        await lease.withFencedTransaction(async (session) => {
          await reconcileAddOns(session, existingOrder);
          await OrderGenerationItem.updateOne(
            { _id: item._id, runId, status: "pending" },
            { $set: { status: "completed", orderId: existingOrder._id, completedAt: new Date() } },
            { session },
          );
        });
        const linkedItem = await OrderGenerationItem.findById(item._id).lean();
        if (linkedItem?.status === "completed") return;
      }
    }
    throw error;
  }
}

async function processCustomer(
  runId: mongoose.Types.ObjectId,
  userId: mongoose.Types.ObjectId,
  subscriptions: Array<Record<string, any>>,
  addOns: Array<Record<string, any>>,
  deliveryDate: string,
  cutoffAt: Date,
  lease: GenerationLease,
): Promise<void> {
  let item = await getOrCreateItem(runId, userId, lease);
  if (item.status === "completed") return;
  if (item.status === "failed") throw new Error(item.failureSummary ?? "Generation result requires Admin attention");

  if (!item.snapshotReady) {
    const snapshot = await buildCustomerSnapshot(userId, subscriptions, addOns, deliveryDate, cutoffAt);
    item = await persistItemSnapshot(runId, item._id, snapshot, lease);
    if (!item) throw new Error("Generation result could not be reloaded after snapshotting");
    if (item.status === "completed") return;
  }

  await createOrderAndCompleteItem(item, deliveryDate, runId, lease);
  const saved = await OrderGenerationItem.findById(item._id).lean();
  if (saved?.status !== "completed") throw new Error("Customer order generation did not complete atomically");
}

async function recordCustomerFailure(
  runId: mongoose.Types.ObjectId,
  userId: mongoose.Types.ObjectId,
  error: unknown,
  lease: GenerationLease,
): Promise<void> {
  await lease.withFencedTransaction(async (session) => {
    const item = await OrderGenerationItem.findOneAndUpdate(
      { runId, userId },
      { $setOnInsert: { runId, userId, status: "pending", snapshotReady: false } },
      { upsert: true, returnDocument: "after", setDefaultsOnInsert: true, session },
    ).lean();
    if (!item || item.status === "completed") return;
    await OrderGenerationItem.updateOne(
      { _id: item._id, runId, status: { $ne: "completed" } },
      { $set: { status: "failed", failureSummary: failureMessage(error) } },
      { session },
    );
  });
}

async function processAttempt(
  runId: mongoose.Types.ObjectId,
  deliveryDate: string,
  cutoffAt: Date,
  lease: GenerationLease,
) {
  const subscriptions = await Subscription.find({
    status: { $in: ["active", "product_unavailable"] },
    startDate: { $lte: deliveryDate },
  }).lean();
  const addOns = await AddOn.find({ deliveryDate, status: "pending" }).lean();
  const byUser = new Map<string, Array<Record<string, any>>>();
  for (const subscription of subscriptions) {
    const userId = String(subscription.userId);
    const items = byUser.get(userId) ?? [];
    items.push(subscription);
    byUser.set(userId, items);
  }
  const addOnsByUser = new Map<string, Array<Record<string, any>>>();
  for (const addOn of addOns) {
    const userId = String(addOn.userId);
    if (!byUser.has(userId)) byUser.set(userId, []);
    const items = addOnsByUser.get(userId) ?? [];
    items.push(addOn);
    addOnsByUser.set(userId, items);
  }

  const transientErrors: unknown[] = [];
  const permanentErrors: unknown[] = [];
  for (const [userId, userSubscriptions] of byUser) {
    try {
      await processCustomer(runId, new mongoose.Types.ObjectId(userId), userSubscriptions, addOnsByUser.get(userId) ?? [], deliveryDate, cutoffAt, lease);
    } catch (error) {
      if (error instanceof LeaseLostError) throw error;
      if (isDuplicateKeyError(error)) {
        const completed = await OrderGenerationItem.findOne({ runId, userId, status: "completed" }).lean();
        if (completed) continue;
      }
      if (isTransientError(error)) {
        transientErrors.push(error);
      } else {
        await recordCustomerFailure(runId, new mongoose.Types.ObjectId(userId), error, lease);
        permanentErrors.push(error);
      }
    }
  }
  return { transientErrors, permanentErrors };
}

async function updateRunAndRelease(
  lease: GenerationLease,
  status: "completed" | "failed_requires_admin_attention",
  errors: readonly unknown[] = [],
) {
  const set: Record<string, unknown> = { status };
  if (status === "completed") set.completedAt = new Date();
  else set.failureSummary = errorSummary(errors);
  return lease.finish(set);
}

async function executeClaimedRun(
  run: { _id: mongoose.Types.ObjectId; businessDate: string; cutoffAt: Date; attemptsInCycle: number; leaseToken?: string },
  leaseToken: string,
): Promise<RunOutcome> {
  const lease = new GenerationLease(run._id, leaseToken);
  const transientErrors: unknown[] = [];
  let attemptsInCycle = run.attemptsInCycle ?? 0;
  lease.start();
  try {
    while (attemptsInCycle < MAX_ATTEMPTS_PER_CYCLE) {
      const incremented = await lease.incrementAttempt();
      if (!incremented) {
        const current = await OrderGenerationRun.findById(run._id).lean();
        return { run: current, acquired: false };
      }
      attemptsInCycle = incremented.attemptsInCycle;

      try {
        const result = await processAttempt(run._id, run.businessDate, run.cutoffAt, lease);
        if (result.permanentErrors.length > 0) {
          const failed = await updateRunAndRelease(lease, "failed_requires_admin_attention", result.permanentErrors);
          return { run: failed, acquired: true };
        }
        if (result.transientErrors.length > 0) {
          transientErrors.push(...result.transientErrors);
          if (attemptsInCycle >= MAX_ATTEMPTS_PER_CYCLE) break;
        } else {
          const completed = await updateRunAndRelease(lease, "completed");
          return { run: completed, acquired: true };
        }
      } catch (error) {
        if (error instanceof LeaseLostError) throw error;
        if (!isTransientError(error)) {
          const failed = await updateRunAndRelease(lease, "failed_requires_admin_attention", [error]);
          return { run: failed, acquired: true };
        }
        transientErrors.push(error);
        if (attemptsInCycle >= MAX_ATTEMPTS_PER_CYCLE) break;
      }

      await new Promise((resolve) => setTimeout(resolve, RETRY_BACKOFF_MS[attemptsInCycle - 1]));
    }

    const failed = await updateRunAndRelease(lease, "failed_requires_admin_attention", transientErrors);
    return { run: failed, acquired: true };
  } catch (error) {
    if (!(error instanceof LeaseLostError)) throw error;
    const current = await OrderGenerationRun.findById(run._id).lean();
    return { run: current, acquired: false };
  } finally {
    await lease.stop();
  }
}

export async function generateOrders(now = new Date()): Promise<RunOutcome> {
  let context: GenerationRunContext;
  try {
    context = await getGenerationCutoffContext(now);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(500, API_ERROR_CODES.SETTINGS_UNAVAILABLE, "Business cutoff settings are invalid");
  }

  const existing = await OrderGenerationRun.findOne({ businessDate: context.deliveryDate }).lean();
  if (!existing && !generationCutoffHasPassed(now, context)) {
    throw new AppError(409, API_ERROR_CODES.ORDER_GENERATION_NOT_DUE, "Order generation is not due until the current business cutoff");
  }
  const run = existing ?? await findOrCreateRun(context);
  if (!run || run.status !== "running") return { run, acquired: false };
  const claim = await claimRun(run, now);
  if (!claim) {
    const current = await OrderGenerationRun.findById(run._id).lean();
    return { run: current, acquired: false };
  }
  return executeClaimedRun(claim.run, claim.leaseToken);
}

export async function backfillMissedOrderGeneration(deliveryDate: string, now = new Date()): Promise<RunOutcome> {
  let context: GenerationRunContext;
  try {
    context = await getGenerationCutoffContext(now);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(500, API_ERROR_CODES.SETTINGS_UNAVAILABLE, "Business cutoff settings are invalid");
  }
  const existing = await OrderGenerationRun.exists({ businessDate: deliveryDate });
  assertBackfillEligible(deliveryDate, now, context, Boolean(existing));

  const run = await createBackfillRun(context);
  const claim = await claimRun(run, now);
  if (!claim) {
    const current = await OrderGenerationRun.findById(run._id).lean();
    return { run: current, acquired: false };
  }
  return executeClaimedRun(claim.run, claim.leaseToken);
}

export async function retryFailedOrderGeneration(runId: string): Promise<RunOutcome> {
  if (!mongoose.isValidObjectId(runId)) {
    throw new AppError(404, API_ERROR_CODES.GENERATION_RUN_NOT_FOUND, "Order generation run not found");
  }
  const current = await OrderGenerationRun.findById(runId).lean();
  if (!current) throw new AppError(404, API_ERROR_CODES.GENERATION_RUN_NOT_FOUND, "Order generation run not found");
  if (current.status !== "failed_requires_admin_attention") {
    throw new AppError(409, API_ERROR_CODES.GENERATION_RUN_NOT_RETRYABLE, "Order generation run is not awaiting Admin retry");
  }

  const session = await mongoose.startSession();
  let reset: ClaimedGenerationRun | null;
  try {
    reset = await session.withTransaction(async () => {
      const retriedRun = await OrderGenerationRun.findOneAndUpdate(
        { _id: current._id, status: "failed_requires_admin_attention" },
        {
          $set: { status: "running", attemptsInCycle: 0 },
          $inc: { retryCycle: 1 },
          $unset: { completedAt: 1, failureSummary: 1, leaseToken: 1, leaseUntil: 1 },
        },
        { returnDocument: "after", session },
      ).lean();
      if (!retriedRun) throw new AppError(409, API_ERROR_CODES.GENERATION_RUN_NOT_RETRYABLE, "Order generation run changed before retry");
      await OrderGenerationItem.updateMany(
        { runId: current._id, status: "failed" },
        { $set: { status: "pending" }, $unset: { failureSummary: 1 } },
        { session },
      );
      return retriedRun as ClaimedGenerationRun;
    });
  } finally {
    await session.endSession();
  }
  if (!reset) throw new AppError(409, API_ERROR_CODES.GENERATION_RUN_NOT_RETRYABLE, "Order generation run changed before retry");

  const claim = await claimRun(reset, new Date());
  if (!claim) {
    const latest = await OrderGenerationRun.findById(reset._id).lean();
    return { run: latest, acquired: false };
  }
  return executeClaimedRun(claim.run, claim.leaseToken);
}
