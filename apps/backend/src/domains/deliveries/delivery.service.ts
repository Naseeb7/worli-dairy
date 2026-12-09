import mongoose from "mongoose";
import {
  API_ERROR_CODES,
  type DeliveryActionContract,
  type DeliveryOutcome,
  type DeliveryStopContract,
  RIDER_NOT_DELIVERED_REASONS,
  type RiderNotDeliveredReason,
} from "@worli-dairy/shared";
import { AppError } from "../../middleware/error-handler";
import { instantAtBusinessTime } from "../../utils/business-time";
import { DEFAULT_APP_SETTINGS } from "../settings/settings.constants";
import { getActiveBusinessSettings } from "../settings/business-calendar.service";
import { Order } from "../orders/order.model";
import type { RiderProductLoadContract } from "@worli-dairy/shared";
import { OrderGenerationRun } from "../orders/order-generation.model";
import { User } from "../users/user.model";
import { recordDeliveryDebit } from "../wallet/wallet.service";
import { DeliveryAction } from "./delivery-action.model";
import { reconcileCustomerStreak } from "../rewards/reward.service";

export type RiderDeliveryInput = {
  idempotencyKey: string;
  outcome: DeliveryOutcome;
  reason?: RiderNotDeliveredReason;
  deviceTimestamp?: string;
  gps?: { latitude: number; longitude: number; accuracyMeters?: number };
};

type ReviewInput = { decision: "approved" | "rejected"; reason: string };

function actionMatches(action: any, input: RiderDeliveryInput): boolean {
  const normalizedDeviceTimestamp = input.deviceTimestamp ? new Date(input.deviceTimestamp).toISOString() : undefined;
  return action.outcome === input.outcome
    && (action.reason ?? undefined) === input.reason
    && (action.deviceTimestamp?.toISOString() ?? undefined) === normalizedDeviceTimestamp
    && action.gps?.latitude === input.gps?.latitude
    && action.gps?.longitude === input.gps?.longitude
    && action.gps?.accuracyMeters === input.gps?.accuracyMeters;
}

function deliveryActionDto(action: any): DeliveryActionContract {
  return {
    id: String(action._id),
    orderId: String(action.orderId),
    source: action.source,
    ...(action.riderId ? { riderId: String(action.riderId) } : {}),
    outcome: action.outcome,
    ...(action.reason ? { reason: action.reason } : {}),
    status: action.status,
    ...(action.deviceTimestamp ? { deviceTimestamp: action.deviceTimestamp.toISOString() } : {}),
    serverReceivedAt: action.serverReceivedAt.toISOString(),
    ...(action.effectiveAt ? { effectiveAt: action.effectiveAt.toISOString() } : {}),
    ...(action.processedAt ? { processedAt: action.processedAt.toISOString() } : {}),
    ...(action.gps ? { gps: action.gps } : {}),
    ...(action.reviewedBy ? { reviewedBy: String(action.reviewedBy) } : {}),
    ...(action.reviewedAt ? { reviewedAt: action.reviewedAt.toISOString() } : {}),
    ...(action.reviewDecision ? { reviewDecision: action.reviewDecision } : {}),
    ...(action.reviewReason ? { reviewReason: action.reviewReason } : {}),
  };
}

function orderLines(order: any) {
  return order.items.map((item: any) => ({
    ...(item.subscriptionId ? { subscriptionId: String(item.subscriptionId) } : {}),
    ...(item.addOnId ? { addOnId: String(item.addOnId) } : {}),
    productId: String(item.productId),
    productName: item.productName,
    productQuantity: item.productQuantity,
    productUnit: item.productUnit,
    subscriptionQuantity: item.subscriptionQuantity,
    unitPricePaise: item.unitPricePaise,
    lineTotalPaise: item.lineTotalPaise,
  }));
}

function stopDto(order: any, customer: any): DeliveryStopContract {
  return {
    orderId: String(order._id),
    userId: String(order.userId),
    customer: {
      id: String(customer._id),
      name: customer.name,
      phone: customer.phone,
      ...(customer.address ? { address: customer.address } : {}),
      ...(customer.deliveryInstructions ? { deliveryInstructions: customer.deliveryInstructions } : {}),
    },
    deliveryDate: order.deliveryDate,
    deliveryStatus: order.deliveryStatus,
    ...(order.deliveredAt ? { deliveredAt: order.deliveredAt.toISOString() } : {}),
    subtotalAmountPaise: order.subtotalAmountPaise ?? order.totalAmountPaise,
    discountAmountPaise: order.discountAmountPaise ?? 0,
    totalAmountPaise: order.totalAmountPaise,
    ...(order.offerRedemptionId ? { offerRedemptionId: String(order.offerRedemptionId) } : {}),
    items: orderLines(order),
    ...(order.notDeliveredReason ? { notDeliveredReason: order.notDeliveredReason } : {}),
    ...(order.assignedRiderId ? { assignedRiderId: String(order.assignedRiderId) } : {}),
    ...(order.assignedRouteId ? { assignedRouteId: String(order.assignedRouteId) } : {}),
    ...(order.routeName ? { routeName: order.routeName } : {}),
    ...(order.routeStopOrder !== undefined ? { routeStopOrder: order.routeStopOrder } : {}),
  };
}

async function lockoutForOrder(order: any) {
  const run = await OrderGenerationRun.findById(order.generationRunId).select("settingsSnapshot").lean();
  const settings = run?.settingsSnapshot ?? DEFAULT_APP_SETTINGS;
  return instantAtBusinessTime(order.deliveryDate, "07:00", settings.timezone);
}

async function deliveryWindowForOrder(order: any) {
  const run = await OrderGenerationRun.findById(order.generationRunId).select("settingsSnapshot").lean();
  const settings = run?.settingsSnapshot ?? DEFAULT_APP_SETTINGS;
  return {
    opensAt: instantAtBusinessTime(order.deliveryDate, "04:00", settings.timezone),
    closesAt: instantAtBusinessTime(order.deliveryDate, "07:00", settings.timezone),
  };
}

export async function getTodayRiderDeliveryWindow(riderId: string, now = new Date()) {
  const settings = await getActiveBusinessSettings(now);
  const assignedOrder = await Order.findOne({
    deliveryDate: settings.lastBusinessDate,
    assignedRiderId: riderId,
    status: "scheduled",
  }).select("generationRunId").lean();
  const run = assignedOrder?.generationRunId
    ? await OrderGenerationRun.findById(assignedOrder.generationRunId).select("settingsSnapshot").lean()
    : null;
  const timezone = run?.settingsSnapshot?.timezone ?? settings.timezone;
  const opensAt = instantAtBusinessTime(settings.lastBusinessDate, "04:00", timezone);
  const closesAt = instantAtBusinessTime(settings.lastBusinessDate, "07:00", timezone);
  const state = now.getTime() < opensAt.getTime()
    ? "not_open"
    : now.getTime() < closesAt.getTime() ? "open" : "closed";
  return {
    state,
    deliveryDate: settings.lastBusinessDate,
    timezone,
    opensAt: opensAt.toISOString(),
    closesAt: closesAt.toISOString(),
    issuedAt: now.toISOString(),
  } as const;
}

function conflict(message: string): AppError {
  return new AppError(409, API_ERROR_CODES.DELIVERY_ACTION_CONFLICT, message);
}

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

export async function listTodayDeliveryStops(riderId: string, now = new Date()): Promise<DeliveryStopContract[]> {
  const settings = await getActiveBusinessSettings(now);
  const orders = await Order.find({
    deliveryDate: settings.lastBusinessDate,
    assignedRiderId: riderId,
    status: "scheduled",
    deliveryStatus: { $in: ["open", "delivered", "not_delivered", "pending_review"] },
  }).sort({ routeName: 1, routeStopOrder: 1, userId: 1 }).lean();
  const customers = await User.find({ _id: { $in: orders.map((order) => order.userId) } }).select("name phone address deliveryInstructions").lean();
  const byId = new Map(customers.map((customer) => [String(customer._id), customer]));
  return orders.flatMap((order) => {
    const customer = byId.get(String(order.userId));
    return customer ? [stopDto(order, customer)] : [];
  });
}

export async function getTodayRiderLoadSummary(riderId: string, now = new Date()): Promise<RiderProductLoadContract[]> {
  const settings = await getActiveBusinessSettings(now);
  return Order.aggregate([
    { $match: { deliveryDate: settings.lastBusinessDate, assignedRiderId: new mongoose.Types.ObjectId(riderId), status: "scheduled" } },
    { $unwind: "$items" },
    {
      $group: {
        _id: "$items.productId",
        productName: { $first: "$items.productName" },
        productUnit: { $first: "$items.productUnit" },
        packageCount: { $sum: "$items.subscriptionQuantity" },
        quantity: { $sum: { $multiply: ["$items.productQuantity", "$items.subscriptionQuantity"] } },
      },
    },
    { $sort: { productName: 1 } },
  ]).then((rows) => rows.map((row) => ({
    productId: String(row._id),
    productName: row.productName,
    productUnit: row.productUnit,
    packageCount: row.packageCount,
    quantity: row.quantity,
  })));
}

export async function submitRiderDeliveryAction(
  riderId: string,
  orderId: string,
  input: RiderDeliveryInput,
  receivedAt = new Date(),
  retryLockoutRace = true,
): Promise<{ action: DeliveryActionContract; replayed: boolean }> {
  if (!mongoose.isValidObjectId(orderId)) {
    throw new AppError(404, API_ERROR_CODES.DELIVERY_NOT_FOUND, "Delivery stop not found");
  }
  if (input.outcome === "delivered" && (!input.deviceTimestamp || !input.gps)) {
    throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Delivered actions require a device timestamp and GPS proof");
  }
  if (input.outcome === "not_delivered" && !input.reason) {
    throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Not Delivered actions require a reason");
  }
  if (input.reason && !RIDER_NOT_DELIVERED_REASONS.includes(input.reason)) {
    throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Not Delivered reason is invalid");
  }

  const session = await mongoose.startSession();
  let result: { action: any; replayed: boolean } | null = null;
  let transactionError: unknown;
  try {
    result = await session.withTransaction(async () => {
      const prior = await DeliveryAction.findOne({ orderId, idempotencyKey: input.idempotencyKey }).session(session).lean();
      if (prior) {
        if (!actionMatches(prior, input) || String(prior.riderId) !== riderId) {
          throw new AppError(409, API_ERROR_CODES.IDEMPOTENCY_KEY_CONFLICT, "Idempotency key was already used for a different delivery action");
        }
        return { action: prior, replayed: true };
      }

      const order = await Order.findOne({ _id: orderId, status: "scheduled" }).session(session).lean();
      if (!order) throw new AppError(404, API_ERROR_CODES.DELIVERY_NOT_FOUND, "Delivery stop not found");
      if (!order.assignedRiderId || String(order.assignedRiderId) !== riderId) {
        throw new AppError(403, API_ERROR_CODES.DELIVERY_NOT_ASSIGNED, "Delivery stop is not assigned to this rider");
      }

      const { opensAt, closesAt: lockoutAt } = await deliveryWindowForOrder(order);
      if (receivedAt.getTime() < opensAt.getTime()) {
        throw conflict("Delivery actions are accepted from 04:00 in the business timezone");
      }
      const onTime = receivedAt.getTime() < lockoutAt.getTime();
      if (onTime && order.deliveryStatus !== "open") {
        throw conflict("Delivery stop is no longer open");
      }
      if (!onTime && order.deliveryStatus !== "open"
        && !(order.deliveryStatus === "not_delivered" && order.notDeliveredReason === "missed delivery window")) {
        throw conflict("Delivery stop is not eligible for Admin review");
      }

      if (!onTime && order.deliveryStatus === "open") {
        const missedStop = await Order.updateOne(
          { _id: orderId, assignedRiderId: riderId, status: "scheduled", deliveryStatus: "open" },
          { $set: { deliveryStatus: "not_delivered", notDeliveredReason: "missed delivery window" } },
          { session },
        );
        if (missedStop.modifiedCount !== 1) throw conflict("Delivery stop changed while recording the missed window");
        await DeliveryAction.updateOne(
          { orderId, idempotencyKey: `missed-window:${orderId}` },
          { $setOnInsert: {
            orderId, source: "system", outcome: "not_delivered", reason: "missed delivery window",
            status: "accepted", idempotencyKey: `missed-window:${orderId}`, serverReceivedAt: receivedAt, effectiveAt: lockoutAt, processedAt: receivedAt,
          } },
          { upsert: true, session },
        );
      }

      if (!onTime) {
        const [lateAction] = await DeliveryAction.create([{
          orderId,
          riderId,
          source: "rider",
          outcome: input.outcome,
          reason: input.reason ?? "missed delivery window",
          status: "rejected",
          idempotencyKey: input.idempotencyKey,
          ...(input.deviceTimestamp ? { deviceTimestamp: new Date(input.deviceTimestamp) } : {}),
          serverReceivedAt: receivedAt,
          effectiveAt: lockoutAt,
          processedAt: receivedAt,
          ...(input.gps ? { gps: input.gps } : {}),
        }], { session });
        return { action: lateAction.toObject(), replayed: false };
      }

      const [action] = await DeliveryAction.create([{
        orderId,
        riderId,
        source: "rider",
        outcome: input.outcome,
        ...(input.reason ? { reason: input.reason } : {}),
        status: onTime ? "accepted" : "pending_review",
        idempotencyKey: input.idempotencyKey,
        ...(input.deviceTimestamp ? { deviceTimestamp: new Date(input.deviceTimestamp) } : {}),
        serverReceivedAt: receivedAt,
        ...(onTime ? { processedAt: receivedAt } : {}),
        ...(input.gps ? { gps: input.gps } : {}),
      }], { session });

      const nextStatus = input.outcome;
      const nextReason = input.outcome === "not_delivered" ? input.reason : undefined;
      const orderUpdate = await Order.updateOne(
        {
          _id: orderId,
          assignedRiderId: riderId,
          status: "scheduled",
          deliveryStatus: "open",
        },
        { $set: {
          deliveryStatus: nextStatus,
          ...(nextReason ? { notDeliveredReason: nextReason } : {}),
          ...(onTime && input.outcome === "delivered" ? { deliveredAt: receivedAt } : {}),
          ...(!nextReason && onTime ? { notDeliveredReason: null } : {}),
        } },
        { session },
      );
      if (orderUpdate.modifiedCount !== 1) throw conflict("Delivery stop changed while recording the action");

      if (onTime && input.outcome === "delivered" && order.totalAmountPaise > 0) {
        await recordDeliveryDebit(order.userId, order._id, order.totalAmountPaise, session, {
          subtotalAmountPaise: order.subtotalAmountPaise ?? order.totalAmountPaise,
          discountAmountPaise: order.discountAmountPaise ?? 0,
          ...(order.offerRedemptionId ? { offerRedemptionId: order.offerRedemptionId } : {}),
        });
      }
      await reconcileCustomerStreak(order.userId, session);
      return { action: action.toObject(), replayed: false };
    });
  } catch (error) {
    transactionError = error;
  } finally {
    await session.endSession();
  }
  if (transactionError) {
    if (isDuplicateKeyError(transactionError)) {
      const prior = await DeliveryAction.findOne({ orderId, idempotencyKey: input.idempotencyKey }).lean();
      if (prior && actionMatches(prior, input) && String(prior.riderId) === riderId) {
        return { action: deliveryActionDto(prior), replayed: true };
      }
      if (prior) throw new AppError(409, API_ERROR_CODES.IDEMPOTENCY_KEY_CONFLICT, "Idempotency key was already used for a different delivery action");
      const missedAction = await DeliveryAction.exists({ orderId, idempotencyKey: `missed-window:${orderId}` });
      if (missedAction && retryLockoutRace) {
        return submitRiderDeliveryAction(riderId, orderId, input, receivedAt, false);
      }
      if (missedAction) throw conflict("Another late delivery action is already pending or recorded");
    }
    throw transactionError;
  }
  if (!result) throw new Error("Delivery action transaction did not complete");
  return { action: deliveryActionDto(result.action), replayed: result.replayed };
}

export async function processDeliveryLockout(now = new Date(), assignedRiderId?: string) {
  const orders = await Order.find({
    status: "scheduled",
    deliveryStatus: "open",
    ...(assignedRiderId ? { assignedRiderId } : {}),
  }).lean();
  let marked = 0;
  for (const order of orders) {
    const lockoutAt = await lockoutForOrder(order);
    if (now.getTime() < lockoutAt.getTime()) continue;
    const session = await mongoose.startSession();
    try {
      const changed = await session.withTransaction(async () => {
        const update = await Order.updateOne(
          { _id: order._id, status: "scheduled", deliveryStatus: "open" },
          { $set: { deliveryStatus: "not_delivered", notDeliveredReason: "missed delivery window" } },
          { session },
        );
        if (update.modifiedCount !== 1) return false;
        await DeliveryAction.updateOne(
          { orderId: order._id, idempotencyKey: `missed-window:${order._id}` },
          { $setOnInsert: {
            orderId: order._id,
            source: "system",
            outcome: "not_delivered",
            reason: "missed delivery window",
            status: "accepted",
            idempotencyKey: `missed-window:${order._id}`,
            serverReceivedAt: now,
            effectiveAt: lockoutAt,
            processedAt: now,
          } },
          { upsert: true, session },
        );
        await reconcileCustomerStreak(order.userId, session);
        return true;
      });
      if (changed) marked += 1;
    } finally {
      await session.endSession();
    }
  }
  return { marked };
}

export async function listPendingDeliveryReviews() {
  const actions = await DeliveryAction.find({ status: "pending_review" }).sort({ serverReceivedAt: 1 }).lean();
  const orders = await Order.find({ _id: { $in: actions.map((action) => action.orderId) } }).lean();
  const byOrderId = new Map(orders.map((order) => [String(order._id), order]));
  const customers = await User.find({ _id: { $in: orders.map((order) => order.userId) } }).select("name phone address deliveryInstructions").lean();
  const byUserId = new Map(customers.map((customer) => [String(customer._id), customer]));
  return actions.map((action) => ({
    action: deliveryActionDto(action),
    order: byOrderId.has(String(action.orderId))
      ? (() => {
        const order = byOrderId.get(String(action.orderId));
        const customer = order && byUserId.get(String(order.userId));
        return order && customer ? stopDto(order, customer) : null;
      })()
      : null,
  }));
}

export async function listDeliveryActionHistory(orderId: string): Promise<DeliveryActionContract[]> {
  if (!mongoose.isValidObjectId(orderId)) {
    throw new AppError(404, API_ERROR_CODES.DELIVERY_NOT_FOUND, "Delivery stop not found");
  }
  if (!(await Order.exists({ _id: orderId }))) {
    throw new AppError(404, API_ERROR_CODES.DELIVERY_NOT_FOUND, "Delivery stop not found");
  }
  const actions = await DeliveryAction.find({ orderId }).sort({ createdAt: 1, _id: 1 }).lean();
  return actions.map(deliveryActionDto);
}

export async function reviewPendingDeliveryAction(orderId: string, adminId: string, input: ReviewInput) {
  if (!mongoose.isValidObjectId(orderId)) {
    throw new AppError(404, API_ERROR_CODES.DELIVERY_NOT_FOUND, "Delivery review not found");
  }
  const session = await mongoose.startSession();
  try {
    const result = await session.withTransaction(async () => {
      const order = await Order.findOne({ _id: orderId, deliveryStatus: "pending_review" }).session(session).lean();
      if (!order?.pendingDeliveryActionId) {
        const prior = await DeliveryAction.findOne({ orderId, reviewDecision: { $exists: true } }).session(session).lean();
        if (prior?.reviewDecision === input.decision && prior.reviewReason === input.reason) {
          return { action: prior, replayed: true };
        }
        throw new AppError(409, API_ERROR_CODES.DELIVERY_REVIEW_CONFLICT, "Delivery review is no longer pending");
      }
      const action = await DeliveryAction.findOne({
        _id: order.pendingDeliveryActionId,
        orderId,
        status: "pending_review",
      }).session(session).lean();
      if (!action) throw new AppError(409, API_ERROR_CODES.DELIVERY_REVIEW_CONFLICT, "Delivery review is no longer pending");

      const now = new Date();
      const acceptedDelivery = input.decision === "approved" && action.outcome === "delivered";
      const finalReason = acceptedDelivery
        ? null
        : action.outcome === "not_delivered" && input.decision === "approved"
          ? action.reason ?? "missed delivery window"
          : "missed delivery window";
      const updatedOrder = await Order.updateOne(
        { _id: orderId, deliveryStatus: "pending_review", pendingDeliveryActionId: action._id },
        { $set: {
          deliveryStatus: acceptedDelivery ? "delivered" : "not_delivered",
          notDeliveredReason: finalReason,
          ...(acceptedDelivery ? { deliveredAt: now } : {}),
        }, $unset: { pendingDeliveryActionId: 1 } },
        { session },
      );
      if (updatedOrder.modifiedCount !== 1) throw new AppError(409, API_ERROR_CODES.DELIVERY_REVIEW_CONFLICT, "Delivery review changed before it could be saved");

      if (acceptedDelivery && order.totalAmountPaise > 0) {
        await recordDeliveryDebit(order.userId, order._id, order.totalAmountPaise, session, {
          subtotalAmountPaise: order.subtotalAmountPaise ?? order.totalAmountPaise,
          discountAmountPaise: order.discountAmountPaise ?? 0,
          ...(order.offerRedemptionId ? { offerRedemptionId: order.offerRedemptionId } : {}),
        });
      }

      const updatedAction = await DeliveryAction.findOneAndUpdate(
        { _id: action._id, status: "pending_review" },
        { $set: {
          status: input.decision,
          reviewedBy: adminId,
          reviewedAt: now,
          reviewDecision: input.decision,
          reviewReason: input.reason,
          processedAt: now,
        } },
        { returnDocument: "after", session },
      ).lean();
      if (!updatedAction) throw new AppError(409, API_ERROR_CODES.DELIVERY_REVIEW_CONFLICT, "Delivery review changed before it could be saved");
      await reconcileCustomerStreak(order.userId, session);
      return { action: updatedAction, replayed: false };
    });
    if (!result) throw new Error("Delivery review transaction did not complete");
    return { action: deliveryActionDto(result.action), replayed: result.replayed };
  } finally {
    await session.endSession();
  }
}
