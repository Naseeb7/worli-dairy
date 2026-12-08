jest.mock("../src/domains/users/user.model", () => ({ User: { updateOne: jest.fn() } }));
jest.mock("../src/domains/products/product.model", () => ({ Product: { updateOne: jest.fn() } }));
jest.mock("../src/domains/settings/settings.model", () => ({ Settings: { updateOne: jest.fn().mockResolvedValue({}) } }));
jest.mock("../src/domains/settings/business-calendar.service", () => ({ ensureSettingsBaseline: jest.fn().mockResolvedValue(undefined) }));
import { User } from "../src/domains/users/user.model";
import { Product } from "../src/domains/products/product.model";
import { Settings } from "../src/domains/settings/settings.model";
import { ensureSettingsBaseline } from "../src/domains/settings/business-calendar.service";
import { seedCoreData } from "../src/seed/seed";

describe("seedCoreData", () => {
  it("initializes demo users and products without overwriting existing data", async () => {
    const users = new Map<string, Record<string, unknown>>([
      ["9000000001", { phone: "9000000001", name: "Custom Consumer", role: "admin", isActive: false }],
    ]);
    const products = new Map<string, Record<string, unknown>>([
      ["Whole Milk", { name: "Whole Milk", description: "Custom description", pricePaise: 9999, isActive: false }],
    ]);
    (User.updateOne as jest.Mock).mockImplementation(async (filter, update, options) => {
      expect(options).toEqual({ upsert: true });
      expect(update).toHaveProperty("$setOnInsert");
      expect(update).not.toHaveProperty("$set");
      if (!users.has(filter.phone)) users.set(filter.phone, { ...update.$setOnInsert });
    });
    (Product.updateOne as jest.Mock).mockImplementation(async (filter, update, options) => {
      expect(options).toEqual({ upsert: true });
      expect(update).toHaveProperty("$setOnInsert");
      expect(update).not.toHaveProperty("$set");
      if (!products.has(filter.name)) products.set(filter.name, { ...update.$setOnInsert });
    });

    await seedCoreData();
    await seedCoreData();

    expect(User.updateOne).toHaveBeenCalledTimes(46);
    expect(Product.updateOne).toHaveBeenCalledTimes(12);
    expect(Settings.updateOne).toHaveBeenCalledTimes(2);
    expect(ensureSettingsBaseline).toHaveBeenCalledTimes(2);
    expect(users.get("9000000001")).toEqual({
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
    expect(products.get("Toned Milk")).toMatchObject({ name: "Toned Milk", pricePaise: 5600, isActive: true });
    expect(Settings.updateOne).toHaveBeenCalledWith(
      { _id: "app" },
      { $setOnInsert: { subscriptionCutoff: "20:00", riderLockout: "07:00", timezone: "Asia/Kolkata" } },
      { upsert: true },
    );
  });
});
