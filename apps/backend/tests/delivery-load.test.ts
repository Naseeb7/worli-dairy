jest.mock("../src/domains/orders/order.model", () => ({ Order: { aggregate: jest.fn() } }));
jest.mock("../src/domains/settings/business-calendar.service", () => ({
  getActiveBusinessSettings: jest.fn(async () => ({ lastBusinessDate: "2026-12-09" })),
}));
jest.mock("../src/domains/orders/order-generation.model", () => ({ OrderGenerationRun: {} }));
jest.mock("../src/domains/users/user.model", () => ({ User: {} }));
jest.mock("../src/domains/wallet/wallet.service", () => ({ recordDeliveryDebit: jest.fn() }));
jest.mock("../src/domains/deliveries/delivery-action.model", () => ({ DeliveryAction: {} }));

import { Order } from "../src/domains/orders/order.model";
import { getTodayRiderLoadSummary } from "../src/domains/deliveries/delivery.service";

describe("rider product load summary", () => {
  it("aggregates each scheduled order line by product and excludes cancelled orders", async () => {
    const objectId = "507f1f77bcf86cd799439011";
    (Order.aggregate as jest.Mock).mockResolvedValue([
      { _id: objectId, productName: "Milk", productUnit: "L", quantity: 5 },
    ]);

    await expect(getTodayRiderLoadSummary(objectId)).resolves.toEqual([
      { productId: objectId, productName: "Milk", productUnit: "L", quantity: 5 },
    ]);
    const pipeline = (Order.aggregate as jest.Mock).mock.calls[0][0];
    expect(pipeline[0].$match).toMatchObject({ status: "scheduled", deliveryDate: "2026-12-09" });
    expect(pipeline[2].$group.quantity.$sum.$multiply).toEqual(["$items.productQuantity", "$items.subscriptionQuantity"]);
  });
});
