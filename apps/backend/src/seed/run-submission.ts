import mongoose from "mongoose";
import { env } from "../config/env";
import { connectDatabase } from "../config/database";
import { addBusinessDays } from "../utils/business-time";
import { getActiveBusinessSettings } from "../domains/settings/business-calendar.service";
import { CustomerStreak } from "../domains/rewards/customer-streak.model";
import { Offer } from "../domains/offers/offer.model";
import { Order } from "../domains/orders/order.model";
import { Product } from "../domains/products/product.model";
import { Subscription } from "../domains/subscriptions/subscription.model";
import { User } from "../domains/users/user.model";
import { Wallet } from "../domains/wallet/wallet.model";
import { normalizePhone } from "../domains/auth/auth.service";
import { seedCoreData } from "./seed";
import { DEMO_NO_SUBSCRIPTION_PHONE } from "./seed.constants";

const SUBMISSION_CONSUMER_PHONE = "9000000002";
const SUBMISSION_RIDER_PHONES = ["9110000001", "9110000002"];

function assertTargetDatabase(): void {
  const expectedDatabase = process.env.SEED_TARGET_DATABASE?.trim();
  if (!expectedDatabase) {
    throw new Error("SEED_TARGET_DATABASE is required. Set it to the exact database name before running the submission seed.");
  }

  const configuredDatabase = decodeURIComponent(new URL(env.MONGODB_URI).pathname.split("/").filter(Boolean)[0] ?? "");
  if (!configuredDatabase || configuredDatabase !== expectedDatabase) {
    throw new Error(
      `Submission seed refused: MONGODB_URI targets "${configuredDatabase || "(no database)"}", but SEED_TARGET_DATABASE is "${expectedDatabase}".`,
    );
  }
}

async function verifySubmissionData(): Promise<void> {
  const business = await getActiveBusinessSettings();
  const firstHistoryDate = addBusinessDays(business.lastBusinessDate, -7);

  const consumer = await User.findOne({
    phone: normalizePhone(SUBMISSION_CONSUMER_PHONE),
    role: "consumer",
    isActive: true,
  }).lean();
  if (!consumer) throw new Error("Submission consumer account is missing.");

  const [productCount, consumerCount, riderCount, adminCount, activeSubscription, wallet, streak, historyCount, activeOfferCount, openRouteIds] = await Promise.all([
    Product.countDocuments(),
    User.countDocuments({ role: "consumer", isActive: true, phone: /^900000\d{4}$/ }),
    User.countDocuments({ role: "rider", isActive: true, phone: { $in: SUBMISSION_RIDER_PHONES.map(normalizePhone) } }),
    User.countDocuments({ role: "admin", isActive: true, phone: normalizePhone("9220000001") }),
    Subscription.findOne({ userId: consumer._id, status: "active" }).lean(),
    Wallet.findOne({ userId: consumer._id }).lean(),
    CustomerStreak.findOne({ userId: consumer._id }).lean(),
    Order.countDocuments({
      userId: consumer._id,
      deliveryDate: { $gte: firstHistoryDate, $lt: business.lastBusinessDate },
      deliveryStatus: "delivered",
    }),
    Offer.countDocuments({ status: "active", startsAt: { $lte: new Date() }, endsAt: { $gt: new Date() } }),
    Order.distinct("assignedRouteId", {
      deliveryDate: business.lastBusinessDate,
      deliveryStatus: "open",
      assignedRouteId: { $exists: true },
    }),
  ]);

  const newConsumer = await User.findOne({
    phone: normalizePhone(DEMO_NO_SUBSCRIPTION_PHONE),
    role: "consumer",
    isActive: true,
  }).select("_id").lean();
  const newConsumerSubscription = newConsumer
    ? await Subscription.exists({ userId: newConsumer._id, status: "active" })
    : null;

  const failures: string[] = [];
  if (productCount < 6) failures.push(`products: expected >= 6, found ${productCount}`);
  if (consumerCount < 20) failures.push(`consumers: expected >= 20, found ${consumerCount}`);
  if (riderCount < 2) failures.push(`riders: expected 2, found ${riderCount}`);
  if (adminCount < 1) failures.push(`Admin account: expected 1, found ${adminCount}`);
  if (!activeSubscription) failures.push("submission consumer has no active subscription");
  if (!wallet || wallet.balancePaise <= 0) failures.push("submission consumer wallet is missing or empty");
  if (!streak || streak.currentStreak < 7) failures.push(`submission consumer streak: expected >= 7, found ${streak?.currentStreak ?? 0}`);
  if (historyCount < 7) failures.push(`submission consumer delivered history: expected >= 7, found ${historyCount}`);
  if (!newConsumer || newConsumerSubscription) failures.push("new-consumer account is missing or has an active subscription");
  if (activeOfferCount < 2) failures.push(`active offers: expected >= 2, found ${activeOfferCount}`);
  if (openRouteIds.filter(Boolean).length < 2) failures.push(`today's open rider routes: expected >= 2, found ${openRouteIds.filter(Boolean).length}`);

  if (failures.length) {
    throw new Error(`Submission seed verification failed:\\n- ${failures.join("\\n- ")}`);
  }

  console.log("Submission seed verified:");
  console.log(`- Operational date: ${business.lastBusinessDate} (IST)`);
  console.log(`- Products: ${productCount}; consumers: ${consumerCount}; riders: ${riderCount}; Admin: ${adminCount}`);
  console.log(`- Consumer ${SUBMISSION_CONSUMER_PHONE}: active subscription, positive wallet, ${streak?.currentStreak ?? 0}-day streak, ${historyCount} delivered history days`);
  console.log(`- New consumer ${DEMO_NO_SUBSCRIPTION_PHONE}: no active subscription`);
  console.log(`- Active offers: ${activeOfferCount}; today's open routes: ${openRouteIds.filter(Boolean).length}`);
}

async function main(): Promise<void> {
  try {
    assertTargetDatabase();
    await connectDatabase();
    if (mongoose.connection.name !== process.env.SEED_TARGET_DATABASE?.trim()) {
      throw new Error(`Connected database "${mongoose.connection.name}" does not match SEED_TARGET_DATABASE.`);
    }
    await seedCoreData();
    await verifySubmissionData();
    console.log("Submission demo data seeded successfully. Mock OTP: 123456");
  } catch (error) {
    console.error("Submission seed failed:", error);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

void main();
