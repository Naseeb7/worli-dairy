import mongoose from "mongoose";
import { ORDER_GENERATION_SKIP_REASONS, type AdminRewardConfigurationContract, type ConsumerRewardSummaryContract, type OrderGenerationSkipReason } from "@worli-dairy/shared";
import { CustomerStreak } from "./customer-streak.model";
import { RewardAward } from "./reward-award.model";
import { RewardConfiguration } from "./reward-configuration.model";
import { Order } from "../orders/order.model";
import { OrderGenerationItem, OrderGenerationRun } from "../orders/order-generation.model";
import { recordRewardCredit } from "../wallet/wallet.service";
import { WalletTransaction } from "../wallet/wallet.model";

type ConfiguredMilestone = { deliveryCount: number; rewardType: "wallet_credit"; valuePaise?: number; enabled: boolean };
export type StreakDayOutcome = { delivered: boolean; notDelivered: boolean; failedScheduledDelivery: boolean; pendingReview: boolean; scheduled: boolean; orderId?: mongoose.Types.ObjectId };
type MutableStreakDayOutcome = StreakDayOutcome;

export function applyGenerationSkipReason(outcome: MutableStreakDayOutcome, reason?: OrderGenerationSkipReason): void {
  switch (reason) {
    case "product_unavailable":
    case "wallet_ineligible":
      outcome.scheduled = true;
      outcome.failedScheduledDelivery = true;
      return;
    case "paused":
    case "skipped_date":
      outcome.scheduled = true;
      return;
    case "subscription_inactive":
    case "not_started":
    case "cancelled":
    case "not_scheduled":
      return;
    case undefined:
      // Older or malformed skips without a reason have no provable scheduled outcome.
      return;
    default: {
      const exhaustive: never = reason;
      return exhaustive;
    }
  }
}

export function foldStreakOutcomes(outcomes: Map<string, StreakDayOutcome>, milestones: ConfiguredMilestone[]) {
  let currentStreak = 0;
  let lastSuccessfulDeliveryDate: string | undefined;
  let lastProcessedScheduledDeliveryDate: string | undefined;
  const milestoneOrders = new Map<number, { orderId: mongoose.Types.ObjectId; deliveryDate: string }>();
  for (const [date, outcome] of [...outcomes.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    if (!outcome.scheduled || outcome.pendingReview) continue;
    lastProcessedScheduledDeliveryDate = date;
    if (outcome.notDelivered || outcome.failedScheduledDelivery) {
      currentStreak = 0;
      continue;
    }
    if (outcome.delivered) {
      currentStreak += 1;
      lastSuccessfulDeliveryDate = date;
      if (outcome.orderId) {
        for (const milestone of milestones) {
          if (currentStreak >= milestone.deliveryCount && !milestoneOrders.has(milestone.deliveryCount)) {
            milestoneOrders.set(milestone.deliveryCount, { orderId: outcome.orderId, deliveryDate: date });
          }
        }
      }
    }
  }
  return { currentStreak, lastSuccessfulDeliveryDate, lastProcessedScheduledDeliveryDate, milestoneOrders };
}

/** Rebuilds from immutable delivery/generation records inside the caller's transaction. */
export async function reconcileCustomerStreak(userId: mongoose.Types.ObjectId, session: mongoose.ClientSession): Promise<void> {
  // MongoDB sessions must execute transaction operations sequentially.
  const orders = await Order.find({ userId }).session(session).lean();
  const items = await OrderGenerationItem.find({ userId, status: "completed" }).session(session).lean();
  const configuration = await RewardConfiguration.findById("default").session(session).lean();
  const existingAwards = await RewardAward.find({ userId }).select("milestoneDays").session(session).lean();
  const runs = items.length
    ? await OrderGenerationRun.find({ _id: { $in: items.map((item) => item.runId) } }).select("_id businessDate").session(session).lean()
    : [];
  const runDates = new Map(runs.map((run) => [String(run._id), run.businessDate]));
  const outcomes = new Map<string, MutableStreakDayOutcome>();
  const entry = (date: string) => {
    const current = outcomes.get(date) ?? { delivered: false, notDelivered: false, failedScheduledDelivery: false, pendingReview: false, scheduled: false };
    outcomes.set(date, current);
    return current;
  };
  for (const order of orders) {
    const date = entry(order.deliveryDate);
    if (order.status !== "cancelled" && order.deliveryStatus === "delivered") {
      date.delivered = true;
      date.scheduled = true;
      date.orderId = order._id;
    } else if (order.status !== "cancelled" && order.deliveryStatus === "not_delivered") {
      date.notDelivered = true;
      date.scheduled = true;
      date.orderId = order._id;
    } else if (order.status !== "cancelled" && order.deliveryStatus === "pending_review") {
      date.pendingReview = true;
    }
  }
  for (const item of items) {
    const businessDate = runDates.get(String(item.runId));
    if (!businessDate) continue;
    const date = entry(businessDate);
    for (const result of item.subscriptionResults ?? []) {
      if (result.outcome === "skipped") {
        const reason = result.reason as OrderGenerationSkipReason | undefined;
        if (reason !== undefined && !ORDER_GENERATION_SKIP_REASONS.includes(reason)) {
          throw new Error(`Unsupported order-generation skip reason: ${String(reason)}`);
        }
        applyGenerationSkipReason(date, reason);
      } else {
        date.scheduled = true;
      }
    }
  }
  const milestones: ConfiguredMilestone[] = (configuration?.milestones ?? [])
    .filter((milestone: ConfiguredMilestone) => milestone.enabled && milestone.valuePaise !== undefined);
  const streak = foldStreakOutcomes(outcomes, milestones);

  await CustomerStreak.updateOne(
    { userId },
    { $set: { currentStreak: streak.currentStreak, ...(streak.lastSuccessfulDeliveryDate ? { lastSuccessfulDeliveryDate: streak.lastSuccessfulDeliveryDate } : {}),
      ...(streak.lastProcessedScheduledDeliveryDate ? { lastProcessedScheduledDeliveryDate: streak.lastProcessedScheduledDeliveryDate } : {}) },
      $unset: { ...(!streak.lastSuccessfulDeliveryDate ? { lastSuccessfulDeliveryDate: 1 } : {}),
        ...(!streak.lastProcessedScheduledDeliveryDate ? { lastProcessedScheduledDeliveryDate: 1 } : {}) },
      $setOnInsert: { userId } },
    { upsert: true, session, runValidators: true },
  );

  if (!configuration) return;
  const alreadyAwarded = new Set(existingAwards.map((award) => award.milestoneDays));
  for (const milestone of milestones) {
    const source = streak.milestoneOrders.get(milestone.deliveryCount);
    if (!source || alreadyAwarded.has(milestone.deliveryCount) || milestone.valuePaise === undefined) continue;
    const rewardIdempotencyKey = `reward:${String(userId)}:${milestone.deliveryCount}`;
    const priorTransaction = await WalletTransaction.findOne({ userId, idempotencyKey: rewardIdempotencyKey }).session(session).lean();
    if (priorTransaction) continue;
    const transaction = await recordRewardCredit(userId, milestone.deliveryCount, milestone.valuePaise, session);
    await RewardAward.create([{
      userId,
      milestoneDays: milestone.deliveryCount,
      sourceOrderId: source.orderId,
      deliveryDate: source.deliveryDate,
      configurationRevision: configuration.revision,
      rewardType: milestone.rewardType,
      rewardValuePaise: milestone.valuePaise,
      walletTransactionId: transaction._id,
    }], { session });
  }
}

export async function getConsumerRewardSummary(userId: string): Promise<ConsumerRewardSummaryContract> {
  const [streak, configuration, awards] = await Promise.all([
    CustomerStreak.findOne({ userId }).lean(),
    RewardConfiguration.findById("default").lean(),
    RewardAward.find({ userId }).sort({ milestoneDays: 1 }).lean(),
  ]);
  const currentStreak = streak?.currentStreak ?? 0;
  const configured: ConfiguredMilestone[] = (configuration?.milestones ?? [])
    .filter((milestone: ConfiguredMilestone) => milestone.enabled)
    .sort((a: ConfiguredMilestone, b: ConfiguredMilestone) => a.deliveryCount - b.deliveryCount);
  const next = configured.find((milestone) => milestone.deliveryCount > currentStreak);
  return {
    currentStreak,
    ...(streak?.lastSuccessfulDeliveryDate ? { lastSuccessfulDeliveryDate: streak.lastSuccessfulDeliveryDate } : {}),
    ...(streak?.lastProcessedScheduledDeliveryDate ? { lastProcessedScheduledDeliveryDate: streak.lastProcessedScheduledDeliveryDate } : {}),
    ...(next ? { nextMilestoneDays: next.deliveryCount, progressToNextMilestone: Math.min(currentStreak, next.deliveryCount) } : {}),
    awardedRewards: awards.map((award) => ({
      milestoneDays: award.milestoneDays,
      deliveryDate: award.deliveryDate,
      rewardType: award.rewardType,
      rewardValuePaise: award.rewardValuePaise,
      awardedAt: award.createdAt.toISOString(),
    })),
  };
}

export async function getAdminRewardConfiguration(): Promise<AdminRewardConfigurationContract> {
  const configuration = await RewardConfiguration.findById("default").lean();
  return {
    revision: configuration?.revision ?? 0,
    milestones: (configuration?.milestones ?? [7, 30, 90].map((deliveryCount) => ({ deliveryCount, rewardType: "wallet_credit" as const, enabled: false })))
      .map((milestone: ConfiguredMilestone) => ({ ...milestone })),
  };
}

export async function updateAdminRewardConfiguration(
  input: AdminRewardConfigurationContract["milestones"],
  adminId: string,
): Promise<AdminRewardConfigurationContract> {
  const session = await mongoose.startSession();
  try {
    const config = await session.withTransaction(async () => {
      const current = await RewardConfiguration.findById("default").session(session);
      const revision = (current?.revision ?? 0) + 1;
      if (!current) {
        const [created] = await RewardConfiguration.create([{ _id: "default", revision, milestones: input, updatedBy: adminId }], { session });
        return created.toObject();
      }
      current.revision = revision;
      current.milestones = input as typeof current.milestones;
      current.updatedBy = new mongoose.Types.ObjectId(adminId);
      await current.save({ session });
      return current.toObject();
    });
    if (!config) throw new Error("Reward configuration update transaction did not complete");
    return { revision: config.revision, milestones: config.milestones.map((milestone: ConfiguredMilestone) => ({ ...milestone })) };
  } finally {
    await session.endSession();
  }
}
