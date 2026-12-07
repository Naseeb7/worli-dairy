jest.mock("../src/domains/users/user.model", () => ({ User: { updateOne: jest.fn().mockResolvedValue({}) } }));
jest.mock("../src/domains/products/product.model", () => ({ Product: { updateOne: jest.fn().mockResolvedValue({}) } }));
jest.mock("../src/domains/settings/settings.model", () => ({ Settings: { updateOne: jest.fn().mockResolvedValue({}) } }));
import { User } from "../src/domains/users/user.model";
import { Product } from "../src/domains/products/product.model";
import { Settings } from "../src/domains/settings/settings.model";
import { seedCoreData } from "../src/seed/seed";

describe("seedCoreData", () => {
  it("upserts the same demo dataset on repeated runs", async () => {
    await seedCoreData();
    await seedCoreData();
    expect(User.updateOne).toHaveBeenCalledTimes(46);
    expect(Product.updateOne).toHaveBeenCalledTimes(12);
    expect(Settings.updateOne).toHaveBeenCalledTimes(2);
    expect(User.updateOne).toHaveBeenCalledWith(
      { phone: "9220000001" },
      { $set: { name: "Demo Admin", role: "admin", isActive: true, phone: "9220000001" } },
      { upsert: true },
    );
    expect(Settings.updateOne).toHaveBeenCalledWith(
      { _id: "app" },
      { $setOnInsert: { subscriptionCutoff: "20:00", riderLockout: "07:00", timezone: "Asia/Kolkata" } },
      { upsert: true },
    );
  });
});
