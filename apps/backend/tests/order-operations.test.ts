import { AppError } from "../src/middleware/error-handler";
import { Order } from "../src/domains/orders/order.model";
import { cancelScheduledOrder, listOrdersForDate } from "../src/domains/orders/order-operations.service";

describe("Admin order cancellation", () => {
  beforeEach(() => jest.restoreAllMocks());

  it("atomically changes a scheduled order and records the Admin, reason and timestamp", async () => {
    const saved = { _id: "507f1f77bcf86cd799439011", status: "cancelled", cancellationReason: "Customer request" };
    jest.spyOn(Order, "findOneAndUpdate").mockReturnValue({ lean: async () => saved } as never);

    await expect(cancelScheduledOrder("507f1f77bcf86cd799439011", "507f1f77bcf86cd799439012", " Customer request "))
      .resolves.toBe(saved);
    const [filter, update, options] = (Order.findOneAndUpdate as jest.Mock).mock.calls[0];
    expect(filter).toEqual({
      _id: "507f1f77bcf86cd799439011",
      status: "scheduled",
      $or: [{ deliveryStatus: "open" }, { deliveryStatus: { $exists: false } }],
    });
    expect(update.$set).toMatchObject({ status: "cancelled", cancelledBy: "507f1f77bcf86cd799439012", cancellationReason: "Customer request" });
    expect(update.$set.cancelledAt).toBeInstanceOf(Date);
    expect(options).toMatchObject({ returnDocument: "after", runValidators: true });
  });

  it("reports an existing non-scheduled order as not cancellable", async () => {
    jest.spyOn(Order, "findOneAndUpdate").mockReturnValue({ lean: async () => null } as never);
    jest.spyOn(Order, "exists").mockResolvedValue({ _id: "507f1f77bcf86cd799439011" } as never);

    await expect(cancelScheduledOrder("507f1f77bcf86cd799439011", "507f1f77bcf86cd799439012", "test reason"))
      .rejects.toMatchObject<AppError>({ statusCode: 409, code: "ORDER_NOT_CANCELLABLE" });
  });

  it("reports an unknown order", async () => {
    jest.spyOn(Order, "findOneAndUpdate").mockReturnValue({ lean: async () => null } as never);
    jest.spyOn(Order, "exists").mockResolvedValue(null);

    await expect(cancelScheduledOrder("507f1f77bcf86cd799439011", "507f1f77bcf86cd799439012", "test reason"))
      .rejects.toMatchObject({ statusCode: 404, code: "ORDER_NOT_FOUND" });
  });

  it("returns cancellation reason in the shared order DTO", async () => {
    const order = {
      _id: "507f1f77bcf86cd799439011",
      userId: "507f1f77bcf86cd799439012",
      deliveryDate: "2026-12-09",
      items: [],
      totalAmountPaise: 100,
      status: "cancelled",
      cancelledAt: new Date("2026-12-08T10:00:00.000Z"),
      cancelledBy: "507f1f77bcf86cd799439013",
      cancellationReason: "Customer request",
    };
    const query = { sort: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([order]) }) };
    jest.spyOn(Order, "find").mockReturnValue(query as never);

    await expect(listOrdersForDate("2026-12-09")).resolves.toEqual([expect.objectContaining({
      id: order._id,
      userId: order.userId,
      cancellationReason: "Customer request",
    })]);
  });
});
