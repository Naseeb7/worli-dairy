import { AppError } from "../src/middleware/error-handler";
import { Order } from "../src/domains/orders/order.model";
import { cancelScheduledOrder } from "../src/domains/orders/order-operations.service";

describe("Admin order cancellation", () => {
  beforeEach(() => jest.restoreAllMocks());

  it("atomically changes a scheduled order and records the Admin and timestamp", async () => {
    const saved = { _id: "507f1f77bcf86cd799439011", status: "cancelled" };
    jest.spyOn(Order, "findOneAndUpdate").mockReturnValue({ lean: async () => saved } as never);

    await expect(cancelScheduledOrder("507f1f77bcf86cd799439011", "507f1f77bcf86cd799439012"))
      .resolves.toBe(saved);
    const [filter, update, options] = (Order.findOneAndUpdate as jest.Mock).mock.calls[0];
    expect(filter).toEqual({ _id: "507f1f77bcf86cd799439011", status: "scheduled" });
    expect(update.$set).toMatchObject({ status: "cancelled", cancelledBy: "507f1f77bcf86cd799439012" });
    expect(update.$set.cancelledAt).toBeInstanceOf(Date);
    expect(options).toMatchObject({ returnDocument: "after", runValidators: true });
  });

  it("reports an existing non-scheduled order as not cancellable", async () => {
    jest.spyOn(Order, "findOneAndUpdate").mockReturnValue({ lean: async () => null } as never);
    jest.spyOn(Order, "exists").mockResolvedValue({ _id: "507f1f77bcf86cd799439011" } as never);

    await expect(cancelScheduledOrder("507f1f77bcf86cd799439011", "507f1f77bcf86cd799439012"))
      .rejects.toMatchObject<AppError>({ statusCode: 409, code: "ORDER_NOT_CANCELLABLE" });
  });

  it("reports an unknown order", async () => {
    jest.spyOn(Order, "findOneAndUpdate").mockReturnValue({ lean: async () => null } as never);
    jest.spyOn(Order, "exists").mockResolvedValue(null);

    await expect(cancelScheduledOrder("507f1f77bcf86cd799439011", "507f1f77bcf86cd799439012"))
      .rejects.toMatchObject({ statusCode: 404, code: "ORDER_NOT_FOUND" });
  });
});
