import mongoose from "mongoose";
import { Order } from "../src/domains/orders/order.model";
import { OrderGenerationItem, OrderGenerationRun } from "../src/domains/orders/order-generation.model";
import { MAX_AUDIT_REASON_LENGTH } from "../src/utils/validation-limits";

const objectId = () => new mongoose.Types.ObjectId();

describe("Order persistence models", () => {
  it("validates a scheduled order with immutable product and price snapshots", async () => {
    const order = new Order({
      userId: objectId(),
      deliveryDate: "2026-12-09",
      generationRunId: objectId(),
      items: [{
        subscriptionId: objectId(),
        productId: objectId(),
        productName: "Whole Milk",
        productQuantity: 1,
        productUnit: "L",
        subscriptionQuantity: 2,
        unitPricePaise: 6800,
        lineTotalPaise: 13600,
      }],
      totalAmountPaise: 13600,
    });

    await expect(order.validate()).resolves.toBeUndefined();
    expect(order.status).toBe("scheduled");
    expect(order.deliveryStatus).toBe("open");
    expect(order.items[0]).toMatchObject({ productName: "Whole Milk", unitPricePaise: 6800, lineTotalPaise: 13600 });
  });

  it("persists review pointers and delivery timestamps on orders", async () => {
    const pendingActionId = objectId();
    const deliveredAt = new Date("2026-12-09T01:20:00.000Z");
    const order = new Order({
      userId: objectId(),
      deliveryDate: "2026-12-09",
      generationRunId: objectId(),
      items: [{
        subscriptionId: objectId(), productId: objectId(), productName: "Milk", productQuantity: 1,
        productUnit: "L", subscriptionQuantity: 1, unitPricePaise: 100, lineTotalPaise: 100,
      }],
      totalAmountPaise: 100,
      deliveryStatus: "pending_review",
      pendingDeliveryActionId: pendingActionId,
      deliveredAt,
    });
    await expect(order.validate()).resolves.toBeUndefined();
    expect(order.pendingDeliveryActionId).toEqual(pendingActionId);
    expect(order.deliveredAt).toEqual(deliveredAt);
  });

  it("preserves a trimmed Admin cancellation reason on the order", async () => {
    const order = new Order({
      userId: objectId(),
      deliveryDate: "2026-12-09",
      generationRunId: objectId(),
      items: [{
        subscriptionId: objectId(), productId: objectId(), productName: "Milk", productQuantity: 1,
        productUnit: "L", subscriptionQuantity: 1, unitPricePaise: 100, lineTotalPaise: 100,
      }],
      totalAmountPaise: 100,
      status: "cancelled",
      cancelledAt: new Date(),
      cancelledBy: objectId(),
      cancellationReason: "  Customer request  ",
    });

    await expect(order.validate()).resolves.toBeUndefined();
    expect(order.cancellationReason).toBe("Customer request");
    const invalid = new Order({ ...order.toObject(), cancellationReason: "r".repeat(MAX_AUDIT_REASON_LENGTH + 1) });
    await expect(invalid.validate()).rejects.toThrow();
  });

  it("rejects empty orders, invalid business dates, and unsafe monetary values", async () => {
    const base = {
      userId: objectId(),
      deliveryDate: "2026-12-09",
      generationRunId: objectId(),
      items: [{
        subscriptionId: objectId(), productId: objectId(), productName: "Milk", productQuantity: 1,
        productUnit: "L", subscriptionQuantity: 1, unitPricePaise: 10, lineTotalPaise: 10,
      }],
      totalAmountPaise: 10,
    };
    await expect(new Order({ ...base, items: [] }).validate()).rejects.toThrow();
    await expect(new Order({ ...base, deliveryDate: "2026-2-09" }).validate()).rejects.toThrow();
    await expect(new Order({ ...base, totalAmountPaise: Number.MAX_SAFE_INTEGER + 1 }).validate()).rejects.toThrow();
  });

  it("declares database uniqueness for customer-day orders and run/customer results", () => {
    expect(Order.schema.indexes()).toContainEqual([
      { userId: 1, deliveryDate: 1 }, { unique: true },
    ]);
    expect(OrderGenerationRun.schema.indexes()).toContainEqual([
      { businessDate: 1 }, { unique: true },
    ]);
    expect(OrderGenerationItem.schema.indexes()).toContainEqual([
      { runId: 1, userId: 1 }, { unique: true },
    ]);
  });

  it("defaults a generation run to running and keeps cutoff balance snapshots on customer results", async () => {
    const cutoffAt = new Date("2026-12-08T14:30:00.000Z");
    const run = new OrderGenerationRun({ businessDate: "2026-12-09", cutoffAt });
    const item = new OrderGenerationItem({
      runId: objectId(),
      userId: objectId(),
      walletBalancePaiseAtCutoff: 850,
      walletEligibleAtCutoff: true,
    });

    await expect(run.validate()).resolves.toBeUndefined();
    await expect(item.validate()).resolves.toBeUndefined();
    expect(run.status).toBe("running");
    expect(run.retryCycle).toBe(0);
    expect(run.attemptsInCycle).toBe(0);
    expect(item.walletBalancePaiseAtCutoff).toBe(850);
    expect(item.walletEligibleAtCutoff).toBe(true);
  });
});
