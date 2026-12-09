import mongoose from "mongoose";
import { API_ERROR_CODES, type ConsumerCalendarEntry } from "@worli-dairy/shared";
import { AppError } from "../../middleware/error-handler";
import { addBusinessDays } from "../../utils/business-time";
import { Order } from "../orders/order.model";
import { OrderGenerationItem, OrderGenerationRun } from "../orders/order-generation.model";

function validateRange(from: string, to: string): void {
  const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`))
    && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
  if (!validDate(from) || !validDate(to) || from > to) {
    throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Calendar date range is invalid");
  }
  const days = (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000;
  if (days > 366) throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Calendar date range cannot exceed 367 days");
}

export async function listConsumerDeliveryCalendar(
  userId: string,
  from: string,
  to: string,
): Promise<ConsumerCalendarEntry[]> {
  validateRange(from, to);
  const orders = await Order.find({ userId, deliveryDate: { $gte: from, $lte: to } }).sort({ deliveryDate: -1 }).lean();
  const entries: ConsumerCalendarEntry[] = [];
  const representedDates = new Set<string>();
  for (const order of orders) {
    representedDates.add(order.deliveryDate);
    if (order.status === "scheduled" && order.deliveryStatus === "pending_review") {
      entries.push({
        deliveryDate: order.deliveryDate,
        status: "pending_review",
        orderId: String(order._id),
        items: order.items.map((item: any) => ({
          productId: String(item.productId), productName: item.productName,
          quantity: item.productQuantity * item.subscriptionQuantity, unit: item.productUnit,
        })),
        totalAmountPaise: order.totalAmountPaise,
        subtotalAmountPaise: order.subtotalAmountPaise ?? order.totalAmountPaise,
        discountAmountPaise: order.discountAmountPaise ?? 0,
      });
      continue;
    }
    if (order.status === "scheduled" && order.deliveryStatus === "open") {
      entries.push({
        deliveryDate: order.deliveryDate,
        status: "upcoming",
        orderId: String(order._id),
        items: order.items.map((item: any) => ({
          productId: String(item.productId), productName: item.productName,
          quantity: item.productQuantity * item.subscriptionQuantity, unit: item.productUnit,
        })),
        totalAmountPaise: order.totalAmountPaise,
        subtotalAmountPaise: order.subtotalAmountPaise ?? order.totalAmountPaise,
        discountAmountPaise: order.discountAmountPaise ?? 0,
      });
      continue;
    }
    if (order.status === "cancelled") {
      entries.push({
        deliveryDate: order.deliveryDate,
        status: "cancelled",
        orderId: String(order._id),
        ...(order.cancellationReason ? { reason: order.cancellationReason } : {}),
        items: order.items.map((item: any) => ({
          productId: String(item.productId), productName: item.productName,
          quantity: item.productQuantity * item.subscriptionQuantity, unit: item.productUnit,
        })),
        totalAmountPaise: order.totalAmountPaise,
      });
      continue;
    }
    if (order.deliveryStatus === "delivered") {
      entries.push({
        deliveryDate: order.deliveryDate,
        status: "delivered",
        orderId: String(order._id),
        ...(order.deliveredAt ? { deliveredAt: order.deliveredAt.toISOString() } : {}),
        items: order.items.map((item: any) => ({
          productId: String(item.productId), productName: item.productName,
          quantity: item.productQuantity * item.subscriptionQuantity, unit: item.productUnit,
        })),
        totalAmountPaise: order.totalAmountPaise,
        subtotalAmountPaise: order.subtotalAmountPaise ?? order.totalAmountPaise,
        discountAmountPaise: order.discountAmountPaise ?? 0,
        ...(order.offerRedemptionId ? { offerRedemptionId: String(order.offerRedemptionId) } : {}),
      });
    } else if (order.deliveryStatus === "not_delivered") {
      entries.push({
        deliveryDate: order.deliveryDate, status: "not_delivered", orderId: String(order._id),
        ...(order.notDeliveredReason ? { reason: order.notDeliveredReason } : {}),
        items: order.items.map((item: any) => ({
          productId: String(item.productId), productName: item.productName,
          quantity: item.productQuantity * item.subscriptionQuantity, unit: item.productUnit,
        })),
        totalAmountPaise: order.totalAmountPaise,
        subtotalAmountPaise: order.subtotalAmountPaise ?? order.totalAmountPaise,
        discountAmountPaise: order.discountAmountPaise ?? 0,
        ...(order.offerRedemptionId ? { offerRedemptionId: String(order.offerRedemptionId) } : {}),
      });
    }
  }

  const runs = await OrderGenerationRun.find({ businessDate: { $gte: from, $lte: to } }).select("_id businessDate").lean();
  const runDates = new Map(runs.map((run) => [String(run._id), run.businessDate]));
  const items = runs.length
    ? await OrderGenerationItem.find({ userId: new mongoose.Types.ObjectId(userId), runId: { $in: runs.map((run) => run._id) }, status: "completed" }).lean()
    : [];
  for (const item of items) {
    const date = runDates.get(String(item.runId));
    if (!date || representedDates.has(date) || item.orderId) continue;
    const reasons = [
      ...(item.subscriptionResults ?? []).filter((result: any) => result.outcome === "skipped").map((result: any) => result.reason),
      ...(item.addOnResults ?? []).filter((result: any) => result.outcome === "skipped").map((result: any) => result.reason),
    ].filter(Boolean);
    if (reasons.length === 0) continue;
    representedDates.add(date);
    entries.push({ deliveryDate: date, status: "skipped", reason: [...new Set(reasons)].join(", ") });
  }
  return entries.sort((left, right) => right.deliveryDate.localeCompare(left.deliveryDate));
}

export async function getConsumerUpcomingDelivery(userId: string, businessDate: string) {
  const entries = await listConsumerDeliveryCalendar(userId, businessDate, addBusinessDays(businessDate, 366));
  const upcomingEntries = entries.filter((entry) => entry.status === "upcoming" || entry.status === "pending_review");
  const deliveryDate = upcomingEntries.reduce<string | null>(
    (earliest, entry) => earliest === null || entry.deliveryDate < earliest ? entry.deliveryDate : earliest,
    null,
  );
  return {
    businessDate,
    deliveryDate,
    entries: deliveryDate ? upcomingEntries.filter((entry) => entry.deliveryDate === deliveryDate) : [],
  };
}
