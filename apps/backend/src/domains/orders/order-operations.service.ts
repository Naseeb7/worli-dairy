import mongoose from "mongoose";
import { API_ERROR_CODES } from "@worli-dairy/shared";
import { AppError } from "../../middleware/error-handler";
import type { OrderContract } from "@worli-dairy/shared";
import { Order } from "./order.model";
import { OrderGenerationItem, OrderGenerationRun } from "./order-generation.model";

export async function getOrderGenerationRun(runId: string) {
  if (!mongoose.isValidObjectId(runId)) {
    throw new AppError(404, API_ERROR_CODES.GENERATION_RUN_NOT_FOUND, "Order generation run not found");
  }
  const run = await OrderGenerationRun.findById(runId).select("businessDate cutoffAt status attemptCount retryCycle lastAttemptAt completedAt failureSummary createdAt updatedAt").lean();
  if (!run) throw new AppError(404, API_ERROR_CODES.GENERATION_RUN_NOT_FOUND, "Order generation run not found");
  const items = await OrderGenerationItem.find({ runId }).select("userId status walletBalancePaiseAtCutoff walletEligibleAtCutoff orderId subscriptionResults failureSummary completedAt").sort({ userId: 1 }).lean();
  return { run, items };
}

export async function listOrdersForDate(deliveryDate: string): Promise<OrderContract[]> {
  const orders = await Order.find({ deliveryDate }).sort({ userId: 1 }).lean();
  return orders.map((order) => ({
    id: String(order._id),
    userId: String(order.userId),
    deliveryDate: order.deliveryDate,
    items: order.items.map((item: any) => ({
      ...(item.subscriptionId ? { subscriptionId: String(item.subscriptionId) } : {}),
      ...(item.addOnId ? { addOnId: String(item.addOnId) } : {}),
      productId: String(item.productId),
      productName: item.productName,
      productQuantity: item.productQuantity,
      productUnit: item.productUnit,
      subscriptionQuantity: item.subscriptionQuantity,
      unitPricePaise: item.unitPricePaise,
      lineTotalPaise: item.lineTotalPaise,
    })),
    subtotalAmountPaise: order.subtotalAmountPaise ?? order.totalAmountPaise,
    discountAmountPaise: order.discountAmountPaise ?? 0,
    totalAmountPaise: order.totalAmountPaise,
    ...(order.offerRedemptionId ? { offerRedemptionId: String(order.offerRedemptionId) } : {}),
    status: order.status,
    ...(order.deliveryStatus ? { deliveryStatus: order.deliveryStatus } : {}),
    ...(order.deliveredAt ? { deliveredAt: order.deliveredAt.toISOString() } : {}),
    ...(order.assignedRiderId ? { assignedRiderId: String(order.assignedRiderId) } : {}),
    ...(order.assignedRouteId ? { assignedRouteId: String(order.assignedRouteId) } : {}),
    ...(order.routeName ? { routeName: order.routeName } : {}),
    ...(order.routeStopOrder !== undefined ? { routeStopOrder: order.routeStopOrder } : {}),
    ...(order.notDeliveredReason ? { notDeliveredReason: order.notDeliveredReason } : {}),
    ...(order.cancelledAt ? { cancelledAt: order.cancelledAt.toISOString() } : {}),
    ...(order.cancelledBy ? { cancelledBy: String(order.cancelledBy) } : {}),
    ...(order.cancellationReason ? { cancellationReason: order.cancellationReason } : {}),
  }));
}

export async function cancelScheduledOrder(orderId: string, adminId: string, reason: string) {
  if (!mongoose.isValidObjectId(orderId)) {
    throw new AppError(404, API_ERROR_CODES.ORDER_NOT_FOUND, "Order not found");
  }
  const order = await Order.findOneAndUpdate(
    { _id: orderId, status: "scheduled", $or: [{ deliveryStatus: "open" }, { deliveryStatus: { $exists: false } }] },
    { $set: { status: "cancelled", cancelledAt: new Date(), cancelledBy: adminId, cancellationReason: reason.trim() } },
    { returnDocument: "after", runValidators: true },
  ).lean();
  if (order) return order;
  const exists = await Order.exists({ _id: orderId });
  if (!exists) throw new AppError(404, API_ERROR_CODES.ORDER_NOT_FOUND, "Order not found");
  throw new AppError(409, API_ERROR_CODES.ORDER_NOT_CANCELLABLE, "Only scheduled orders can be cancelled");
}
