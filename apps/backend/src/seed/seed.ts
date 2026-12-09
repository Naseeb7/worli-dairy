import { Product } from "../domains/products/product.model";
import { Settings } from "../domains/settings/settings.model";
import { DEFAULT_APP_SETTINGS } from "../domains/settings/settings.constants";
import { ensureSettingsBaseline } from "../domains/settings/business-calendar.service";
import { normalizePhone } from "../domains/auth/auth.service";
import { User } from "../domains/users/user.model";
import { RiderRoute } from "../domains/routes/rider-route.model";
import { RewardConfiguration } from "../domains/rewards/reward-configuration.model";
import { seedOperationalData } from "./operational-seed";
import { DEMO_NO_SUBSCRIPTION_PHONE } from "./seed.constants";

type DemoUser = { name: string; phone: string; role: "consumer" | "rider" | "admin"; address?: string; deliveryInstructions?: string };
type DemoConsumer = DemoUser & { role: "consumer"; address: string; deliveryInstructions: string };

const demoConsumers: DemoConsumer[] = Array.from({ length: 20 }, (_, index) => ({
  name: `Demo Consumer ${String(index + 1).padStart(2, "0")}`,
  phone: `900000${String(index + 1).padStart(4, "0")}`,
  role: "consumer",
  address: `${10 + index} ${["Indiranagar", "Jayanagar", "Malleshwaram", "Whitefield"][index % 4]}, Bengaluru, Karnataka`,
  deliveryInstructions: ["Leave at the front door", "Call on arrival", "Hand over at the security desk", "Leave beside the gate"][index % 4],
}));
const demoNoSubscriptionConsumer: DemoConsumer = {
  name: "Demo Consumer 21",
  phone: DEMO_NO_SUBSCRIPTION_PHONE,
  role: "consumer",
  address: "21 Indiranagar, Bengaluru, Karnataka",
  deliveryInstructions: "Call on arrival",
};
const demoUsers: DemoUser[] = [
  ...demoConsumers,
  demoNoSubscriptionConsumer,
  { name: "Demo Rider One", phone: "9110000001", role: "rider" as const },
  { name: "Demo Rider Two", phone: "9110000002", role: "rider" as const },
  { name: "Demo Admin", phone: "9220000001", role: "admin" as const },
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
  await Promise.all(demoUsers.map(({ name, phone, role, ...profile }) => User.updateOne(
    { phone: normalizePhone(phone) },
    { $setOnInsert: { name, role, ...profile, isActive: true, phone: normalizePhone(phone) } },
    { upsert: true },
  )));
  const consumersWithProfiles = [...demoConsumers, demoNoSubscriptionConsumer];
  await Promise.all(consumersWithProfiles.flatMap((user) => [
    User.updateOne(
      { phone: normalizePhone(user.phone), role: "consumer", address: { $exists: false } },
      { $set: { address: user.address ?? "" } },
    ),
    User.updateOne(
      { phone: normalizePhone(user.phone), role: "consumer", deliveryInstructions: { $exists: false } },
      { $set: { deliveryInstructions: user.deliveryInstructions ?? "" } },
    ),
  ]));
  const [riderOne, riderTwo] = await Promise.all([
    User.findOne({ phone: normalizePhone("9110000001"), role: "rider", isActive: true }).select("_id").lean(),
    User.findOne({ phone: normalizePhone("9110000002"), role: "rider", isActive: true }).select("_id").lean(),
  ]);
  if (!riderOne || !riderTwo) throw new Error("Demo riders could not be loaded for route seeding");
  await Promise.all([
    RiderRoute.updateOne({ name: "Bengaluru North Route" }, { $setOnInsert: { name: "Bengaluru North Route", riderId: riderOne._id, isActive: true } }, { upsert: true }),
    RiderRoute.updateOne({ name: "Bengaluru South Route" }, { $setOnInsert: { name: "Bengaluru South Route", riderId: riderTwo._id, isActive: true } }, { upsert: true }),
  ]);
  const [routeOne, routeTwo] = await Promise.all([
    RiderRoute.findOne({ name: "Bengaluru North Route" }).select("_id riderId").lean(),
    RiderRoute.findOne({ name: "Bengaluru South Route" }).select("_id riderId").lean(),
  ]);
  if (!routeOne || !routeTwo) throw new Error("Demo routes could not be loaded after seeding");
  await Promise.all(demoConsumers.map(async (user, index) => {
    const route = index % 2 === 0 ? routeOne : routeTwo;
    await User.updateOne(
      { phone: normalizePhone(user.phone), role: "consumer", assignedRouteId: { $exists: false }, assignedRiderId: { $exists: false } },
      { $set: { assignedRouteId: route._id, assignedRiderId: route.riderId, routeStopOrder: Math.floor(index / 2) + 1 } },
    );
  }));
  await Promise.all(demoProducts.map((product) => Product.updateOne(
    { name: product.name }, { $setOnInsert: { ...product, isActive: true } }, { upsert: true },
  )));
  await Settings.updateOne(
    { _id: "app" },
    { $setOnInsert: DEFAULT_APP_SETTINGS },
    { upsert: true },
  );
  await RewardConfiguration.updateOne(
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
  await ensureSettingsBaseline();
  await seedOperationalData();
}
