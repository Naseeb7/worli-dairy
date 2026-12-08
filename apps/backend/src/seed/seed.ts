import { Product } from "../domains/products/product.model";
import { Settings } from "../domains/settings/settings.model";
import { DEFAULT_APP_SETTINGS } from "../domains/settings/settings.constants";
import { ensureSettingsBaseline } from "../domains/settings/business-calendar.service";
import { normalizePhone } from "../domains/auth/auth.service";
import { User } from "../domains/users/user.model";

const demoUsers = [
  ...Array.from({ length: 20 }, (_, index) => ({ name: `Demo Consumer ${String(index + 1).padStart(2, "0")}`, phone: `900000${String(index + 1).padStart(4, "0")}`, role: "consumer" })),
  { name: "Demo Rider One", phone: "9110000001", role: "rider" },
  { name: "Demo Rider Two", phone: "9110000002", role: "rider" },
  { name: "Demo Admin", phone: "9220000001", role: "admin" },
];
const demoProducts = [
  { name: "Whole Milk", description: "Fresh whole milk", pricePaise: 6800, quantity: 1, unit: "L" },
  { name: "Toned Milk", description: "Fresh toned milk", pricePaise: 5600, quantity: 1, unit: "L" },
  { name: "Double Toned Milk", description: "Fresh double toned milk", pricePaise: 5000, quantity: 1, unit: "L" },
  { name: "Skimmed Milk", description: "Fresh skimmed milk", pricePaise: 4700, quantity: 1, unit: "L" },
  { name: "Curd", description: "Plain fresh curd", pricePaise: 4500, quantity: 500, unit: "g" },
  { name: "Paneer", description: "Fresh paneer", pricePaise: 9000, quantity: 200, unit: "g" },
];

export async function seedCoreData(): Promise<void> {
  await Promise.all(demoUsers.map(({ name, phone, role }) => User.updateOne(
    { phone: normalizePhone(phone) },
    { $setOnInsert: { name, role, isActive: true, phone: normalizePhone(phone) } },
    { upsert: true },
  )));
  await Promise.all(demoProducts.map((product) => Product.updateOne(
    { name: product.name }, { $setOnInsert: { ...product, isActive: true } }, { upsert: true },
  )));
  await Settings.updateOne(
    { _id: "app" },
    { $setOnInsert: DEFAULT_APP_SETTINGS },
    { upsert: true },
  );
  await ensureSettingsBaseline();
}
