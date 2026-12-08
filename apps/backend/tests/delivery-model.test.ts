import mongoose from "mongoose";
import { DeliveryAction } from "../src/domains/deliveries/delivery-action.model";
import { Order } from "../src/domains/orders/order.model";

describe("delivery persistence models", () => {
  it("defaults new orders to open delivery state and indexes rider stops", async () => {
    const order = new Order({
      userId: new mongoose.Types.ObjectId(),
      deliveryDate: "2026-12-09",
      generationRunId: new mongoose.Types.ObjectId(),
      items: [{
        subscriptionId: new mongoose.Types.ObjectId(), productId: new mongoose.Types.ObjectId(),
        productName: "Milk", productQuantity: 1, productUnit: "L", subscriptionQuantity: 1,
        unitPricePaise: 100, lineTotalPaise: 100,
      }],
      totalAmountPaise: 100,
    });
    await expect(order.validate()).resolves.toBeUndefined();
    expect(order.deliveryStatus).toBe("open");
    expect(Order.schema.indexes()).toContainEqual([
      { deliveryDate: 1, assignedRiderId: 1, deliveryStatus: 1 }, {},
    ]);
  });

  it("validates GPS evidence and idempotency uniqueness for actions", async () => {
    const action = new DeliveryAction({
      orderId: new mongoose.Types.ObjectId(),
      riderId: new mongoose.Types.ObjectId(),
      source: "rider",
      outcome: "delivered",
      status: "accepted",
      idempotencyKey: "rider-action-1",
      serverReceivedAt: new Date(),
      gps: { latitude: 19.076, longitude: 72.8777 },
    });
    await expect(action.validate()).resolves.toBeUndefined();
    const invalid = new DeliveryAction({ ...action.toObject(), gps: { latitude: 91, longitude: 181 } });
    await expect(invalid.validate()).rejects.toThrow();
    expect(DeliveryAction.schema.indexes()).toContainEqual([
      { orderId: 1, idempotencyKey: 1 }, { unique: true },
    ]);
  });
});
