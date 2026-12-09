import { Product } from "../src/domains/products/product.model";
import { Subscription } from "../src/domains/subscriptions/subscription.model";
import { Wallet } from "../src/domains/wallet/wallet.model";
import { User } from "../src/domains/users/user.model";
import { createAdminRider, getAdminCustomer, listAdminCustomers } from "../src/domains/users/admin-customer.service";

jest.mock("../src/domains/users/user.model", () => ({ User: { find: jest.fn(), findOne: jest.fn(), create: jest.fn() } }));
jest.mock("../src/domains/subscriptions/subscription.model", () => ({ Subscription: { find: jest.fn() } }));
jest.mock("../src/domains/wallet/wallet.model", () => ({ Wallet: { findOne: jest.fn() } }));
jest.mock("../src/domains/products/product.model", () => ({ Product: { find: jest.fn() } }));

describe("Admin customer and rider service", () => {
  beforeEach(() => jest.clearAllMocks());

  it("lists only consumer records in a stable name order", async () => {
    const createdAt = new Date("2026-12-01T00:00:00.000Z");
    const lean = jest.fn().mockResolvedValue([{ _id: "customer-1", name: "A Customer", phone: "9000000001", isActive: true, createdAt }]);
    const sort = jest.fn().mockReturnValue({ lean });
    const select = jest.fn().mockReturnValue({ sort });
    (User.find as jest.Mock).mockReturnValue({ select });

    await expect(listAdminCustomers()).resolves.toEqual([{
      id: "customer-1", name: "A Customer", phone: "9000000001", isActive: true, createdAt: createdAt.toISOString(),
    }]);
    expect(User.find).toHaveBeenCalledWith({ role: "consumer" });
    expect(sort).toHaveBeenCalledWith({ name: 1, _id: 1 });
  });

  it("returns customer subscriptions with product details and wallet balance", async () => {
    const customerId = "507f1f77bcf86cd799439011";
    const createdAt = new Date("2026-12-01T00:00:00.000Z");
    const updatedAt = new Date("2026-12-02T00:00:00.000Z");
    (User.findOne as jest.Mock).mockReturnValue({
      select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue({ _id: customerId, name: "Customer", phone: "9000000001", isActive: true, createdAt }) }),
    });
    (Subscription.find as jest.Mock).mockReturnValue({ sort: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([{
      _id: "subscription-1", userId: customerId, productId: "product-1", quantity: 2, frequency: "daily", startDate: "2026-12-03", status: "active",
      pauseRanges: [], skippedDates: [], pendingChanges: [], createdAt, updatedAt,
    }]) }) });
    (Wallet.findOne as jest.Mock).mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue({ balancePaise: 1234 }) }) });
    (Product.find as jest.Mock).mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([
      { _id: "product-1", name: "Milk", pricePaise: 500, quantity: 1, unit: "L", isActive: true },
    ]) }) });

    await expect(getAdminCustomer(customerId)).resolves.toMatchObject({
      id: customerId,
      walletBalancePaise: 1234,
      subscriptions: [{ id: "subscription-1", product: { name: "Milk", pricePaise: 500 }, frequency: "daily" }],
    });
  });

  it("creates an active rider and maps a duplicate phone index to conflict", async () => {
    const createdAt = new Date("2026-12-01T00:00:00.000Z");
    (User.create as jest.Mock).mockResolvedValueOnce([{ _id: "rider-1", name: "Rider", phone: "919000000001", role: "rider", isActive: true, createdAt }]);
    await expect(createAdminRider(" Rider ", "+91 90000 00001")).resolves.toMatchObject({ phone: "919000000001", role: "rider", isActive: true });
    expect(User.create).toHaveBeenCalledWith([{ name: "Rider", phone: "919000000001", role: "rider", isActive: true }]);

    (User.create as jest.Mock).mockRejectedValueOnce({ code: 11000 });
    await expect(createAdminRider("Duplicate", "919000000001"))
      .rejects.toMatchObject({ statusCode: 409, code: "USER_PHONE_EXISTS" });
  });
});
