import mongoose from "mongoose";
import { Order } from "../src/domains/orders/order.model";
import { OrderGenerationItem, OrderGenerationRun } from "../src/domains/orders/order-generation.model";
import { getGenerationCutoffContext } from "../src/domains/settings/business-calendar.service";
import { generationCutoffHasPassed } from "../src/domains/orders/order-generation.service";
import { getTomorrowDemand } from "../src/domains/orders/order-demand.service";

jest.mock("../src/domains/settings/business-calendar.service", () => ({ getGenerationCutoffContext: jest.fn() }));
jest.mock("../src/domains/orders/order-generation.service", () => ({ generationCutoffHasPassed: jest.fn() }));
jest.mock("../src/domains/orders/order.model", () => ({ Order: { aggregate: jest.fn() } }));
jest.mock("../src/domains/orders/order-generation.model", () => ({
  OrderGenerationRun: { findOne: jest.fn() },
  OrderGenerationItem: { find: jest.fn() },
}));

const cutoffContext = {
  deliveryDate: "2026-12-09",
  cutoffAt: new Date("2026-12-08T14:30:00.000Z"),
  settingsRevision: 1,
  settingsSnapshot: { subscriptionCutoff: "20:00", riderLockout: "07:00", timezone: "Asia/Kolkata" },
};

describe("Admin tomorrow demand", () => {
  beforeEach(() => jest.clearAllMocks());

  it("returns only completed generated order demand, including add-on lines and skip counts", async () => {
    const runId = new mongoose.Types.ObjectId();
    const completedAt = new Date("2026-12-08T15:00:00.000Z");
    (getGenerationCutoffContext as jest.Mock).mockResolvedValue(cutoffContext);
    (generationCutoffHasPassed as jest.Mock).mockReturnValue(true);
    (OrderGenerationRun.findOne as jest.Mock).mockReturnValue({ lean: jest.fn().mockResolvedValue({ _id: runId, status: "completed", completedAt }) });
    (Order.aggregate as jest.Mock).mockResolvedValue([{ _id: { productId: "product-id", productQuantity: 1, productUnit: "L" }, productName: "Milk", productQuantity: 1, productUnit: "L", quantity: 7 }]);
    (OrderGenerationItem.find as jest.Mock).mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([{
        subscriptionResults: [{ outcome: "included" }, { outcome: "skipped" }],
        addOnResults: [{ outcome: "included" }, { outcome: "skipped" }],
      }]),
    });

    const result = await getTomorrowDemand(new Date("2026-12-08T15:01:00.000Z"));
    expect(result).toEqual({
      deliveryDate: "2026-12-09",
      locked: true,
      generationStatus: "completed",
      ready: true,
      generatedAt: completedAt.toISOString(),
      products: [{ productId: "product-id", productName: "Milk", productQuantity: 1, productUnit: "L", quantity: 7 }],
      skipped: { subscriptions: 1, addOns: 1 },
    });
    expect(Order.aggregate).toHaveBeenCalledWith(expect.arrayContaining([
      { $match: { generationRunId: runId, deliveryDate: "2026-12-09", status: "scheduled" } },
      { $unwind: "$items" },
    ]));
  });

  it("uses the next calendar delivery date before cutoff and does not expose partial-generation totals", async () => {
    (getGenerationCutoffContext as jest.Mock).mockResolvedValue({
      ...cutoffContext,
      deliveryDate: "2026-12-08",
      cutoffAt: new Date("2026-12-07T14:30:00.000Z"),
    });
    (generationCutoffHasPassed as jest.Mock).mockReturnValue(false);
    (OrderGenerationRun.findOne as jest.Mock).mockReturnValue({ lean: jest.fn().mockResolvedValue({ _id: new mongoose.Types.ObjectId(), status: "running" }) });

    const result = await getTomorrowDemand(new Date("2026-12-08T10:00:00.000Z"));
    expect(result).toMatchObject({
      deliveryDate: "2026-12-09",
      locked: false,
      generationStatus: "running",
      ready: false,
      products: [],
      skipped: { subscriptions: 0, addOns: 0 },
    });
    expect(Order.aggregate).not.toHaveBeenCalled();
    expect(OrderGenerationItem.find).not.toHaveBeenCalled();
  });
});
