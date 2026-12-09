import mongoose from "mongoose";
import { z } from "zod";
import {
  API_ERROR_CODES,
  OFFER_ELIGIBILITY_AUDIENCES,
  OFFER_STATUSES,
  OFFER_TYPES,
  OFFER_VALUE_TYPES,
  type AdminOfferContract,
  type ConsumerOfferContract,
  type OfferUsageReportContract,
} from "@worli-dairy/shared";
import { AppError } from "../../middleware/error-handler";
import { User } from "../users/user.model";
import { Subscription } from "../subscriptions/subscription.model";
import { Order } from "../orders/order.model";
import { Offer } from "./offer.model";
import { OfferCustomerUsage } from "./offer-customer-usage.model";
import { OfferRedemption } from "./offer-redemption.model";
import { getSettings } from "../settings/settings.service";
import { businessTimeAt } from "../../utils/business-time";

const dateTime = z.string().datetime({ offset: true }).transform((value) => new Date(value));
const offerFields = {
  name: z.string().trim().min(1),
  description: z.string().trim().optional(),
  type: z.enum(OFFER_TYPES),
  status: z.enum(OFFER_STATUSES),
  valueType: z.enum(OFFER_VALUE_TYPES),
  value: z.number().int().positive().safe(),
  eligibilityAudience: z.enum(OFFER_ELIGIBILITY_AUDIENCES),
  startsAt: dateTime,
  endsAt: dateTime,
  perCustomerUsageLimit: z.number().int().positive().safe(),
};

export const offerInput = z.object({
  ...offerFields,
  status: z.enum(OFFER_STATUSES).default("draft"),
  eligibilityAudience: z.enum(OFFER_ELIGIBILITY_AUDIENCES).default("all_customers"),
}).strict().superRefine((value, context) => {
  if (value.valueType === "percentage" && value.value > 100) {
    context.addIssue({ code: "custom", path: ["value"], message: "Percentage offer value cannot exceed 100" });
  }
  if (value.endsAt.getTime() <= value.startsAt.getTime()) {
    context.addIssue({ code: "custom", path: ["endsAt"], message: "Offer end must be after its start" });
  }
});

export const offerPatch = z.object({
  ...Object.fromEntries(Object.entries(offerFields).map(([key, schema]) => [key, schema.optional()])),
}).strict().refine((value) => Object.keys(value).length > 0, "At least one offer field is required");

export const offerListQuery = z.object({
  status: z.enum(OFFER_STATUSES).optional(),
  type: z.enum(OFFER_TYPES).optional(),
});

const objectId = z.string().regex(/^[a-f\d]{24}$/i);
export const offerIdSchema = objectId;
export const offerUserParamsSchema = z.object({ offerId: objectId, userId: objectId });

export type CreateOfferInput = z.infer<typeof offerInput>;
export type PatchOfferInput = z.infer<typeof offerPatch>;
export type OfferRedemptionInput = {
  offerId: string;
  userId: string;
  transactionType: "order" | "recharge";
  transactionId: mongoose.Types.ObjectId;
  transactionAmountPaise: number;
  appliedAmountPaise: number;
};

export type OrderOfferCandidate = {
  offerId: string;
  transactionAmountPaise: number;
  appliedAmountPaise: number;
};

export type RechargeOfferCandidate = OrderOfferCandidate;

function notFound(): AppError {
  return new AppError(404, API_ERROR_CODES.OFFER_NOT_FOUND, "Offer not found");
}

function conflict(code: typeof API_ERROR_CODES[keyof typeof API_ERROR_CODES], message: string): AppError {
  return new AppError(409, code, message);
}

function isDuplicateKeyError(error: unknown): error is { code: number; keyPattern?: Record<string, number> } {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

export function calculateAppliedOfferAmountPaise(
  offer: { valueType: "fixed_paise" | "percentage"; value: number },
  transactionAmountPaise: number,
): number {
  if (!Number.isSafeInteger(transactionAmountPaise) || transactionAmountPaise <= 0
    || !Number.isSafeInteger(offer.value) || offer.value <= 0) {
    throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Offer calculation amount and value must be positive safe integers");
  }
  if (offer.valueType === "fixed_paise") return Math.min(offer.value, transactionAmountPaise);
  if (offer.value > 100) throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Percentage offer value cannot exceed 100");
  return Number((BigInt(transactionAmountPaise) * BigInt(offer.value)) / 100n);
}

export function calculateRechargeBonusPaise(
  offer: { valueType: "fixed_paise" | "percentage"; value: number },
  principalAmountPaise: number,
): number {
  if (!Number.isSafeInteger(principalAmountPaise) || principalAmountPaise <= 0
    || !Number.isSafeInteger(offer.value) || offer.value <= 0
    || (offer.valueType === "percentage" && offer.value > 100)) {
    throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Recharge bonus inputs must be valid positive safe integers");
  }
  const bonus = offer.valueType === "fixed_paise"
    ? offer.value
    : Number((BigInt(principalAmountPaise) * BigInt(offer.value)) / 100n);
  if (!Number.isSafeInteger(bonus) || bonus < 0) {
    throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Recharge bonus is outside the supported safe integer range");
  }
  return bonus;
}

function offerDto(offer: Record<string, any>, now = new Date()): AdminOfferContract {
  return {
    id: String(offer._id),
    name: offer.name,
    ...(offer.description !== undefined ? { description: offer.description } : {}),
    type: offer.type,
    status: offer.status,
    valueType: offer.valueType,
    value: offer.value,
    eligibilityAudience: offer.eligibilityAudience,
    startsAt: new Date(offer.startsAt).toISOString(),
    endsAt: new Date(offer.endsAt).toISOString(),
    perCustomerUsageLimit: offer.perCustomerUsageLimit,
    currentlyAvailable: (offer.status === "scheduled" || offer.status === "active")
      && new Date(offer.startsAt).getTime() <= now.getTime()
      && now.getTime() < new Date(offer.endsAt).getTime(),
    createdAt: new Date(offer.createdAt).toISOString(),
    updatedAt: new Date(offer.updatedAt).toISOString(),
  };
}

async function requireOffer(id: string, session?: mongoose.ClientSession) {
  if (!mongoose.isValidObjectId(id)) throw notFound();
  let query = Offer.findById(id);
  if (session) query = query.session(session);
  const offer = await query.lean();
  if (!offer) throw notFound();
  return offer;
}

export async function createOffer(input: CreateOfferInput, adminId: string, now = new Date()): Promise<AdminOfferContract> {
  const settings = await getSettings(now);
  const today = businessTimeAt(now, settings.timezone).date;
  if (businessTimeAt(input.startsAt, settings.timezone).date < today) {
    throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Offer start date cannot be before today's business date");
  }
  const offer = await Offer.create({
    ...input,
    createdBy: new mongoose.Types.ObjectId(adminId),
    updatedBy: new mongoose.Types.ObjectId(adminId),
  });
  return offerDto(offer.toObject());
}

export async function listOffers(filters: z.infer<typeof offerListQuery>, now = new Date()): Promise<AdminOfferContract[]> {
  const offers = await Offer.find({
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.type ? { type: filters.type } : {}),
  }).sort({ updatedAt: -1, _id: -1 }).lean();
  return offers.map((offer) => offerDto(offer, now));
}

export async function listEligibleConsumerOffers(
  userId: string,
  transactionType: "order" | "recharge",
  requestedAmountPaise?: number,
  now = new Date(),
): Promise<ConsumerOfferContract[]> {
  let transactionAmountPaise = requestedAmountPaise;
  if (transactionType === "order") {
    const order = await Order.findOne({ userId, status: "scheduled", deliveryStatus: "open" }).sort({ deliveryDate: 1 }).lean();
    if (!order) return [];
    transactionAmountPaise = order.subtotalAmountPaise ?? order.totalAmountPaise;
    if (order.offerRedemptionId) {
      const redemption = await OfferRedemption.findById(order.offerRedemptionId).lean();
      if (redemption) {
        return [{
          id: String(redemption.offerId), name: redemption.snapshot.name,
          type: "order_discount", valueType: redemption.snapshot.valueType, value: redemption.snapshot.value,
          eligibilityAudience: redemption.snapshot.eligibilityAudience,
          startsAt: redemption.snapshot.startsAt.toISOString(), endsAt: redemption.snapshot.endsAt.toISOString(),
          estimatedSavingsPaise: redemption.snapshot.appliedAmountPaise, selectedForTransaction: true,
        }];
      }
    }
    return [];
  }
  if (typeof transactionAmountPaise !== "number" || !Number.isSafeInteger(transactionAmountPaise) || transactionAmountPaise <= 0) {
    throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Transaction amount must be a positive safe integer");
  }
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const offers = await Offer.find({
    type: "recharge_bonus",
    status: { $in: ["scheduled", "active"] },
    startsAt: { $lte: now },
    endsAt: { $gt: now },
  }).sort({ _id: 1 }).lean();

  const eligible: Array<{ dto: ConsumerOfferContract; id: string }> = [];
  for (const offer of offers) {
    if (offer.eligibilityAudience === "new_subscriber") {
      const [hasSubscription, hasOrder, priorRedemption] = await Promise.all([
        Subscription.exists({ userId: userObjectId }),
        Order.exists({ userId: userObjectId }),
        OfferRedemption.exists({ userId: userObjectId, eligibilityKey: "new_subscriber" }),
      ]);
      if (!hasSubscription || hasOrder || priorRedemption) continue;
    }
    const usage = await OfferCustomerUsage.findOne({ offerId: offer._id, userId: userObjectId }).lean();
    if ((usage?.usageCount ?? 0) >= offer.perCustomerUsageLimit) continue;
    const savings = calculateRechargeBonusPaise(offer, transactionAmountPaise);
    if (savings <= 0) continue;
    eligible.push({
      id: String(offer._id),
      dto: {
        id: String(offer._id),
        name: offer.name,
        ...(offer.description !== undefined ? { description: offer.description } : {}),
        type: offer.type,
        valueType: offer.valueType,
        value: offer.value,
        eligibilityAudience: offer.eligibilityAudience,
        startsAt: offer.startsAt.toISOString(),
        endsAt: offer.endsAt.toISOString(),
        estimatedSavingsPaise: savings,
        selectedForTransaction: false,
      },
    });
  }
  eligible.sort((left, right) => right.dto.estimatedSavingsPaise - left.dto.estimatedSavingsPaise
    || left.id.localeCompare(right.id));
  if (eligible[0]) eligible[0].dto.selectedForTransaction = true;
  return eligible.map(({ dto }) => dto);
}

export async function getOffer(id: string, now = new Date()): Promise<AdminOfferContract> {
  return offerDto(await requireOffer(id), now);
}

export async function updateOffer(id: string, input: PatchOfferInput, adminId: string, now = new Date()): Promise<AdminOfferContract> {
  if (!mongoose.isValidObjectId(id)) throw notFound();
  const settings = await getSettings(now);
  const today = businessTimeAt(now, settings.timezone).date;
  const session = await mongoose.startSession();
  let updated: Record<string, any> | null = null;
  try {
    await session.withTransaction(async () => {
      const offer = await Offer.findById(id).session(session);
      if (!offer) throw notFound();

      const nextStartDate = businessTimeAt(input.startsAt ?? offer.startsAt, settings.timezone).date;
      const existingStartDate = businessTimeAt(offer.startsAt, settings.timezone).date;
      if (nextStartDate < today && nextStartDate !== existingStartDate) {
        throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Offer start date cannot be changed to a past business date");
      }

      const nextLimit = input.perCustomerUsageLimit ?? offer.perCustomerUsageLimit;
      if (nextLimit < offer.perCustomerUsageLimit) {
        const overLimit = await OfferCustomerUsage.exists({ offerId: offer._id, usageCount: { $gt: nextLimit } }).session(session);
        if (overLimit) {
          throw conflict(API_ERROR_CODES.OFFER_USAGE_LIMIT_REACHED, "Usage limit cannot be lower than an existing customer's usage");
        }
      }

      offer.set(input);
      offer.updatedBy = new mongoose.Types.ObjectId(adminId);
      if (offer.endsAt.getTime() <= offer.startsAt.getTime()) {
        throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Offer end must be after its start");
      }
      if (offer.valueType === "percentage" && offer.value > 100) {
        throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Percentage offer value cannot exceed 100");
      }
      await offer.validate();
      await offer.save({ session });
      updated = offer.toObject();
    });
  } finally {
    await session.endSession();
  }
  if (!updated) throw new Error("Offer update transaction did not complete");
  return offerDto(updated, now);
}

export async function getOfferUsageReport(offerId: string): Promise<OfferUsageReportContract> {
  const offer = await requireOffer(offerId);
  const [totalRows, customers] = await Promise.all([
    OfferRedemption.aggregate([
      { $match: { offerId: offer._id } },
      { $group: {
        _id: null,
        redemptionCount: { $sum: 1 },
        totalDiscountPaise: { $sum: { $cond: [{ $eq: ["$snapshot.type", "order_discount"] }, "$snapshot.appliedAmountPaise", 0] } },
        totalRechargeBonusPaise: { $sum: { $cond: [{ $eq: ["$snapshot.type", "recharge_bonus"] }, "$snapshot.appliedAmountPaise", 0] } },
      } },
      { $project: { _id: 0, redemptionCount: 1, totalDiscountPaise: 1, totalRechargeBonusPaise: 1 } },
    ]),
    OfferRedemption.aggregate([
      { $match: { offerId: offer._id } },
      { $group: {
        _id: "$userId",
        redemptionCount: { $sum: 1 },
        totalDiscountPaise: { $sum: { $cond: [{ $eq: ["$snapshot.type", "order_discount"] }, "$snapshot.appliedAmountPaise", 0] } },
        totalRechargeBonusPaise: { $sum: { $cond: [{ $eq: ["$snapshot.type", "recharge_bonus"] }, "$snapshot.appliedAmountPaise", 0] } },
      } },
      { $sort: { _id: 1 } },
      { $project: { _id: 0, userId: { $toString: "$_id" }, redemptionCount: 1, totalDiscountPaise: 1, totalRechargeBonusPaise: 1 } },
    ]),
  ]);
  const totals = totalRows[0] as { redemptionCount: number; totalDiscountPaise: number; totalRechargeBonusPaise: number } | undefined;
  return {
    offerId,
    redemptionCount: totals?.redemptionCount ?? 0,
    totalDiscountPaise: totals?.totalDiscountPaise ?? 0,
    totalRechargeBonusPaise: totals?.totalRechargeBonusPaise ?? 0,
    customers,
  };
}

export async function getCustomerOfferUsage(offerId: string, userId: string) {
  await requireOffer(offerId);
  const [report] = await OfferRedemption.aggregate([
    { $match: { offerId: new mongoose.Types.ObjectId(offerId), userId: new mongoose.Types.ObjectId(userId) } },
    { $group: {
      _id: null,
      redemptionCount: { $sum: 1 },
      totalDiscountPaise: { $sum: { $cond: [{ $eq: ["$snapshot.type", "order_discount"] }, "$snapshot.appliedAmountPaise", 0] } },
      totalRechargeBonusPaise: { $sum: { $cond: [{ $eq: ["$snapshot.type", "recharge_bonus"] }, "$snapshot.appliedAmountPaise", 0] } },
    } },
  ]);
  return {
    offerId, userId, redemptionCount: report?.redemptionCount ?? 0,
    totalDiscountPaise: report?.totalDiscountPaise ?? 0,
    totalRechargeBonusPaise: report?.totalRechargeBonusPaise ?? 0,
  };
}

async function assertEligible(
  offer: Record<string, any>,
  input: OfferRedemptionInput,
  now: Date,
  session: mongoose.ClientSession,
): Promise<void> {
  const correctTransactionType = offer.type === "order_discount"
    ? input.transactionType === "order"
    : input.transactionType === "recharge";
  if (!correctTransactionType || !["scheduled", "active"].includes(offer.status)
    || now.getTime() < offer.startsAt.getTime() || now.getTime() >= offer.endsAt.getTime()) {
    throw conflict(API_ERROR_CODES.OFFER_NOT_ELIGIBLE, "Offer is not eligible for this transaction");
  }

  const user = await User.findOne({ _id: input.userId, role: "consumer", isActive: true }).session(session).lean();
  if (!user) throw conflict(API_ERROR_CODES.OFFER_NOT_ELIGIBLE, "Offer is not eligible for this customer");

  if (offer.eligibilityAudience === "new_subscriber") {
    // New subscriber means at least one subscription record and no previously generated order.
    const hasSubscription = await Subscription.exists({ userId: input.userId }).session(session);
    const priorOrderFilter: Record<string, unknown> = { userId: input.userId };
    if (input.transactionType === "order") priorOrderFilter._id = { $ne: input.transactionId };
    const hasPriorOrder = await Order.exists(priorOrderFilter).session(session);
    const hasPriorNewSubscriberRedemption = await OfferRedemption.exists({
      userId: input.userId,
      eligibilityKey: "new_subscriber",
    }).session(session);
    if (!hasSubscription || hasPriorOrder || hasPriorNewSubscriberRedemption) {
      throw conflict(API_ERROR_CODES.OFFER_NOT_ELIGIBLE, "Customer does not meet the new-subscriber eligibility conditions");
    }
  }
}

export async function selectBestOrderOffer(
  userId: mongoose.Types.ObjectId,
  transactionId: mongoose.Types.ObjectId,
  transactionAmountPaise: number,
  session: mongoose.ClientSession,
  now = new Date(),
): Promise<OrderOfferCandidate | null> {
  if (!Number.isSafeInteger(transactionAmountPaise) || transactionAmountPaise <= 0) {
    throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Order subtotal must be a positive safe integer");
  }

  const user = await User.findOne({ _id: userId, role: "consumer", isActive: true }).session(session).lean();
  if (!user) return null;

  const offers = await Offer.find({
    type: "order_discount",
    status: { $in: ["scheduled", "active"] },
    startsAt: { $lte: now },
    endsAt: { $gt: now },
  }).sort({ _id: 1 }).session(session).lean();
  const candidates: Array<OrderOfferCandidate & { sortKey: string }> = [];

  for (const offer of offers) {
    if (offer.eligibilityAudience === "new_subscriber") {
      const hasSubscription = await Subscription.exists({ userId }).session(session);
      if (!hasSubscription) continue;
      const hasPriorOrder = await Order.exists({ userId, _id: { $ne: transactionId } }).session(session);
      if (hasPriorOrder) continue;
      const priorNewSubscriberRedemption = await OfferRedemption.exists({
        userId,
        eligibilityKey: "new_subscriber",
      }).session(session);
      if (priorNewSubscriberRedemption) continue;
    }

    const usage = await OfferCustomerUsage.findOne({ offerId: offer._id, userId }).session(session).lean();
    if ((usage?.usageCount ?? 0) >= offer.perCustomerUsageLimit) continue;
    const appliedAmountPaise = calculateAppliedOfferAmountPaise(offer, transactionAmountPaise);
    if (appliedAmountPaise === 0) continue;
    candidates.push({ offerId: String(offer._id), transactionAmountPaise, appliedAmountPaise, sortKey: String(offer._id) });
  }

  candidates.sort((left, right) => right.appliedAmountPaise - left.appliedAmountPaise
    || (left.sortKey < right.sortKey ? -1 : left.sortKey > right.sortKey ? 1 : 0));
  const selected = candidates[0];
  if (!selected) return null;
  return {
    offerId: selected.offerId,
    transactionAmountPaise: selected.transactionAmountPaise,
    appliedAmountPaise: selected.appliedAmountPaise,
  };
}

export async function selectBestRechargeOffer(
  userId: mongoose.Types.ObjectId,
  transactionId: mongoose.Types.ObjectId,
  principalAmountPaise: number,
  session: mongoose.ClientSession,
  now = new Date(),
): Promise<RechargeOfferCandidate | null> {
  if (!Number.isSafeInteger(principalAmountPaise) || principalAmountPaise <= 0) {
    throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Recharge amount must be a positive safe integer");
  }
  const user = await User.findOne({ _id: userId, role: "consumer", isActive: true }).session(session).lean();
  if (!user) return null;
  const offers = await Offer.find({
    type: "recharge_bonus", status: { $in: ["scheduled", "active"] },
    startsAt: { $lte: now }, endsAt: { $gt: now },
  }).sort({ _id: 1 }).session(session).lean();
  const candidates: Array<RechargeOfferCandidate & { sortKey: string }> = [];
  for (const offer of offers) {
    if (offer.eligibilityAudience === "new_subscriber") {
      const hasSubscription = await Subscription.exists({ userId }).session(session);
      const hasPriorOrder = await Order.exists({ userId }).session(session);
      const priorRedemption = await OfferRedemption.exists({ userId, eligibilityKey: "new_subscriber" }).session(session);
      if (!hasSubscription || hasPriorOrder || priorRedemption) continue;
    }
    const usage = await OfferCustomerUsage.findOne({ offerId: offer._id, userId }).session(session).lean();
    if ((usage?.usageCount ?? 0) >= offer.perCustomerUsageLimit) continue;
    const appliedAmountPaise = calculateRechargeBonusPaise(offer, principalAmountPaise);
    if (appliedAmountPaise === 0) continue;
    candidates.push({ offerId: String(offer._id), transactionAmountPaise: principalAmountPaise, appliedAmountPaise, sortKey: String(offer._id) });
  }
  candidates.sort((left, right) => right.appliedAmountPaise - left.appliedAmountPaise
    || (left.sortKey < right.sortKey ? -1 : left.sortKey > right.sortKey ? 1 : 0));
  const selected = candidates[0];
  return selected ? {
    offerId: selected.offerId,
    transactionAmountPaise: selected.transactionAmountPaise,
    appliedAmountPaise: selected.appliedAmountPaise,
  } : null;
}

/**
 * Records an offer against a server-owned order/recharge inside the caller's transaction.
 * This function requires a session and deliberately does not start or commit a transaction.
 */
export async function recordOfferRedemption(
  input: OfferRedemptionInput,
  session: mongoose.ClientSession,
  now = new Date(),
) {
  const prior = await OfferRedemption.findOne({
    transactionType: input.transactionType,
    transactionId: input.transactionId,
  }).session(session).lean();
  if (prior) {
    if (!mongoose.isValidObjectId(input.offerId) || !mongoose.isValidObjectId(input.userId)
      || String(prior.offerId) !== String(new mongoose.Types.ObjectId(input.offerId))
      || String(prior.userId) !== String(new mongoose.Types.ObjectId(input.userId))
      || prior.snapshot.transactionAmountPaise !== input.transactionAmountPaise
      || prior.snapshot.appliedAmountPaise !== input.appliedAmountPaise) {
      throw conflict(API_ERROR_CODES.OFFER_REDEMPTION_CONFLICT, "Transaction already has a different offer redemption payload");
    }
    return { redemption: prior, replayed: true };
  }

  if (!mongoose.isValidObjectId(input.offerId) || !mongoose.isValidObjectId(input.userId)) throw notFound();
  if (!Number.isSafeInteger(input.transactionAmountPaise) || input.transactionAmountPaise <= 0
    || !Number.isSafeInteger(input.appliedAmountPaise) || input.appliedAmountPaise <= 0) {
    throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Offer transaction and applied amounts must be positive safe integers");
  }
  const normalizedInput = {
    ...input,
    offerId: String(new mongoose.Types.ObjectId(input.offerId)),
    userId: String(new mongoose.Types.ObjectId(input.userId)),
  };
  const offer = await Offer.findOneAndUpdate(
    {
      _id: normalizedInput.offerId,
      status: { $in: ["scheduled", "active"] },
      startsAt: { $lte: now },
      endsAt: { $gt: now },
    },
    { $inc: { redemptionSequence: 1 } },
    { returnDocument: "after", session },
  ).lean();
  if (!offer) {
    if (!(await Offer.exists({ _id: normalizedInput.offerId }).session(session))) throw notFound();
    throw conflict(API_ERROR_CODES.OFFER_NOT_ELIGIBLE, "Offer is not eligible at the current server time");
  }

  await assertEligible(offer, normalizedInput, now, session);
  const calculatedAmountPaise = input.transactionType === "order"
    ? calculateAppliedOfferAmountPaise(offer, input.transactionAmountPaise)
    : calculateRechargeBonusPaise(offer, input.transactionAmountPaise);
  if (calculatedAmountPaise !== input.appliedAmountPaise) {
    throw conflict(API_ERROR_CODES.OFFER_REDEMPTION_CONFLICT, "Applied offer amount does not match the server calculation");
  }
  const usage = await OfferCustomerUsage.findOneAndUpdate(
    { offerId: offer._id, userId: normalizedInput.userId },
    { $setOnInsert: { offerId: offer._id, userId: normalizedInput.userId } },
    { upsert: true, setDefaultsOnInsert: true, returnDocument: "after", session },
  ).lean();
  if (!usage) throw new Error("Offer usage counter could not be initialized");
  const consumed = await OfferCustomerUsage.findOneAndUpdate(
    { _id: usage._id, usageCount: { $lt: offer.perCustomerUsageLimit } },
    { $inc: { usageCount: 1 } },
    { returnDocument: "after", session },
  ).lean();
  if (!consumed) {
    throw conflict(API_ERROR_CODES.OFFER_USAGE_LIMIT_REACHED, "Customer has reached this offer's usage limit");
  }

  try {
    const [redemption] = await OfferRedemption.create([{
      offerId: offer._id,
      userId: normalizedInput.userId,
      transactionType: normalizedInput.transactionType,
      transactionId: normalizedInput.transactionId,
      ...(offer.eligibilityAudience === "new_subscriber" ? { eligibilityKey: "new_subscriber" } : {}),
      snapshot: {
        name: offer.name,
        type: offer.type,
        valueType: offer.valueType,
        value: offer.value,
        eligibilityAudience: offer.eligibilityAudience,
        startsAt: offer.startsAt,
        endsAt: offer.endsAt,
        perCustomerUsageLimit: offer.perCustomerUsageLimit,
        transactionAmountPaise: input.transactionAmountPaise,
        appliedAmountPaise: input.appliedAmountPaise,
      },
    }], { session });
    return { redemption: redemption.toObject(), replayed: false };
  } catch (error) {
    if (isDuplicateKeyError(error) && error.keyPattern?.eligibilityKey) {
      throw conflict(API_ERROR_CODES.OFFER_NEW_SUBSCRIBER_ALREADY_USED, "Customer has already redeemed a new-subscriber offer");
    }
    if (isDuplicateKeyError(error)) {
      throw conflict(API_ERROR_CODES.OFFER_REDEMPTION_CONFLICT, "Transaction already has an offer redemption");
    }
    throw error;
  }
}
