jest.mock("../src/domains/users/user.model", () => ({ User: { updateOne: jest.fn(), findOne: jest.fn() } }));
jest.mock("../src/domains/routes/rider-route.model", () => ({ RiderRoute: { updateOne: jest.fn(), findOne: jest.fn() } }));
jest.mock("../src/domains/products/product.model", () => ({ Product: { updateOne: jest.fn() } }));
jest.mock("../src/domains/settings/settings.model", () => ({ Settings: { updateOne: jest.fn().mockResolvedValue({}) } }));
jest.mock("../src/domains/rewards/reward-configuration.model", () => ({ RewardConfiguration: { updateOne: jest.fn().mockResolvedValue({}) } }));
jest.mock("../src/domains/settings/business-calendar.service", () => ({ ensureSettingsBaseline: jest.fn().mockResolvedValue(undefined) }));
jest.mock("../src/seed/operational-seed", () => ({ seedOperationalData: jest.fn().mockResolvedValue(undefined) }));
import { User } from "../src/domains/users/user.model";
import { RiderRoute } from "../src/domains/routes/rider-route.model";
import { Product } from "../src/domains/products/product.model";
import { Settings } from "../src/domains/settings/settings.model";
import { RewardConfiguration } from "../src/domains/rewards/reward-configuration.model";
import { ensureSettingsBaseline } from "../src/domains/settings/business-calendar.service";
import { seedOperationalData } from "../src/seed/operational-seed";
import { seedCoreData } from "../src/seed/seed";

describe("seedCoreData", () => {
  it("initializes demo users and products without overwriting existing data", async () => {
    const users = new Map<string, Record<string, unknown>>([
      ["9000000001", { phone: "9000000001", name: "Custom Consumer", role: "admin", isActive: false }],
      ["9000000002", { phone: "9000000002", name: "Existing Consumer", role: "consumer", address: "Custom existing address", isActive: true }],
    ]);
    const products = new Map<string, Record<string, unknown>>([
      ["Whole Milk", { name: "Whole Milk", description: "Custom description", pricePaise: 9999, isActive: false }],
    ]);
    (User.updateOne as jest.Mock).mockImplementation(async (filter, update, options) => {
      if (update.$setOnInsert) {
        expect(options).toEqual({ upsert: true });
        expect(update).not.toHaveProperty("$set");
        if (!users.has(filter.phone)) users.set(filter.phone, { ...update.$setOnInsert });
        return;
      }
      const user = users.get(filter.phone);
      if (user?.role !== "consumer") return;
      if (filter.address?.$exists === false && user.address === undefined) user.address = update.$set.address;
      if (filter.deliveryInstructions?.$exists === false && user.deliveryInstructions === undefined) user.deliveryInstructions = update.$set.deliveryInstructions;
      if (filter.assignedRouteId?.$exists === false && filter.assignedRiderId?.$exists === false
        && user.assignedRiderId === undefined && user.assignedRouteId === undefined) Object.assign(user, update.$set);
    });
    (User.findOne as jest.Mock).mockImplementation((filter) => {
      const value = filter.phone === "9110000001"
        ? { _id: "507f1f77bcf86cd799439011" }
        : filter.phone === "9110000002"
          ? { _id: "507f1f77bcf86cd799439012" }
          : null;
      return { select: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(value) };
    });
    (RiderRoute.updateOne as jest.Mock).mockImplementation(async (_filter, update, options) => {
      expect(options).toEqual({ upsert: true });
      expect(update).toHaveProperty("$setOnInsert");
    });
    (RiderRoute.findOne as jest.Mock).mockImplementation((filter) => {
      const value = filter.name === "Bengaluru North Route"
        ? { _id: "507f1f77bcf86cd799439021", riderId: "507f1f77bcf86cd799439011" }
        : { _id: "507f1f77bcf86cd799439022", riderId: "507f1f77bcf86cd799439012" };
      return { select: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(value) };
    });
    (Product.updateOne as jest.Mock).mockImplementation(async (filter, update, options) => {
      expect(options).toEqual({ upsert: true });
      expect(update).toHaveProperty("$setOnInsert");
      expect(update).not.toHaveProperty("$set");
      if (!products.has(filter.name)) products.set(filter.name, { ...update.$setOnInsert });
    });

    await seedCoreData();
    await seedCoreData();

    expect(User.updateOne).toHaveBeenCalledTimes(172);
    expect(RiderRoute.updateOne).toHaveBeenCalledTimes(4);
    expect(Product.updateOne).toHaveBeenCalledTimes(12);
    expect(Settings.updateOne).toHaveBeenCalledTimes(2);
    expect(RewardConfiguration.updateOne).toHaveBeenCalledTimes(2);
    expect(ensureSettingsBaseline).toHaveBeenCalledTimes(2);
    expect(seedOperationalData).toHaveBeenCalledTimes(2);
    expect(users.get("9000000001")).toMatchObject({
      phone: "9000000001",
      name: "Custom Consumer",
      role: "admin",
      isActive: false,
    });
    expect(products.get("Whole Milk")).toEqual({
      name: "Whole Milk",
      description: "Custom description",
      pricePaise: 9999,
      isActive: false,
    });
    expect(users.get("9220000001")).toMatchObject({ name: "Demo Admin", role: "admin", isActive: true });
    expect(users.get("9000000002")).toMatchObject({
      address: "Custom existing address",
      deliveryInstructions: expect.any(String),
      assignedRouteId: "507f1f77bcf86cd799439022",
      assignedRiderId: "507f1f77bcf86cd799439012",
      routeStopOrder: 1,
    });
    expect(users.get("9000000003")?.address).toEqual(expect.stringContaining("Bengaluru"));
    expect(users.get("9000000021")).toMatchObject({
      name: "Demo Consumer 21",
      role: "consumer",
      isActive: true,
      address: expect.stringContaining("Bengaluru"),
      deliveryInstructions: expect.any(String),
    });
    expect(users.get("9000000021")).not.toHaveProperty("assignedRouteId");
    expect([...users.entries()].filter(([phone, user]) => phone >= "9000000001" && phone <= "9000000020" && user.assignedRouteId)).toHaveLength(19);
    expect([...users.values()].filter((user) => user.role === "consumer")).toHaveLength(20);
    expect([...users.values()].filter((user) => user.role === "rider")).toHaveLength(2);
    expect([...users.values()].filter((user) => user.role === "admin").length).toBeGreaterThanOrEqual(1);
    expect(products.size).toBe(6);
    expect(products.get("Toned Milk")).toMatchObject({ name: "Toned Milk", pricePaise: 5600, isActive: true });
    expect(Settings.updateOne).toHaveBeenCalledWith(
      { _id: "app" },
      { $setOnInsert: { subscriptionCutoff: "20:00", riderLockout: "07:00", timezone: "Asia/Kolkata" } },
      { upsert: true },
    );
    expect(RewardConfiguration.updateOne).toHaveBeenCalledWith(
      { _id: "default" },
      {
        $setOnInsert: {
          _id: "default",
          revision: 1,
          milestones: [7, 30, 90].map((deliveryCount) => ({
            deliveryCount,
            rewardType: "wallet_credit",
            enabled: false,
          })),
        },
      },
      { upsert: true },
    );
  });
});
