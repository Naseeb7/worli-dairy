import mongoose from "mongoose";
import { API_ERROR_CODES } from "@worli-dairy/shared";
import type { RechargeProviderState } from "@worli-dairy/shared";
import { AppError } from "../../middleware/error-handler";
import { recordOfferRedemption, selectBestRechargeOffer } from "../offers/offer.service";
import { OfferRedemption } from "../offers/offer-redemption.model";
import { recordRechargeCredits } from "../wallet/wallet.service";
import { Recharge } from "./recharge.model";
import { RechargePayment } from "./recharge-payment.model";
import { PaymentWebhookEvent } from "./payment-webhook-event.model";
import { RechargeReconciliation } from "./recharge-reconciliation.model";
import { env } from "../../config/env";
import { fetchRazorpayOrder, fetchRazorpayOrderPayments, fetchRazorpayPayment, type RazorpayPayment } from "./razorpay.client";
import { verifyCheckoutSignature } from "./payment-signatures";

type PaymentEventType = "payment.authorized" | "payment.failed" | "payment.captured" | string;
type PaymentOutcome = "processed" | "ignored" | "reconciliation_required";
type ProviderPaymentInput = {
  providerPaymentId: string;
  providerOrderId: string;
  amountPaise: number;
  currency: string;
  status: RazorpayPayment["status"];
  capturedAt?: Date;
};

function conflict(message: string): AppError {
  return new AppError(409, API_ERROR_CODES.RECHARGE_CONFLICT, message);
}

async function recordCase(input: {
  caseKey: string;
  rechargeId: mongoose.Types.ObjectId;
  type: "duplicate_capture" | "payment_id_reused" | "payment_mismatch" | "late_capture_abandoned";
  providerPaymentId?: string;
  providerOrderId?: string;
  originalRechargeId?: mongoose.Types.ObjectId;
  evidence: string;
}, session: mongoose.ClientSession) {
  await RechargeReconciliation.updateOne(
    { caseKey: input.caseKey },
    { $setOnInsert: {
      caseKey: input.caseKey,
      rechargeId: input.rechargeId,
      type: input.type,
      status: "open",
      ...(input.providerPaymentId ? { providerPaymentId: input.providerPaymentId } : {}),
      ...(input.providerOrderId ? { providerOrderId: input.providerOrderId } : {}),
      ...(input.originalRechargeId ? { originalRechargeId: input.originalRechargeId } : {}),
      actions: [{ action: "provider_event", at: new Date(), reason: "Provider settlement requires reconciliation", evidence: input.evidence }],
    } },
    { upsert: true, setDefaultsOnInsert: true, session },
  );
}

function toPaymentStatus(eventType: PaymentEventType, payment: ProviderPaymentInput): "authorized" | "failed" | "captured" {
  if (eventType === "payment.captured" || payment.status === "captured") return "captured";
  if (eventType === "payment.failed" || payment.status === "failed") return "failed";
  return "authorized";
}

async function resolveRecharge(
  payment: ProviderPaymentInput,
  receipt: string | undefined,
  session: mongoose.ClientSession,
) {
  let recharge = await Recharge.findOne({ providerOrderId: payment.providerOrderId }).session(session).lean();
  if (!recharge && receipt) recharge = await Recharge.findOne({ receipt }).session(session).lean();
  if (!recharge) return null;
  if (recharge.status === "order_creation_unknown" || recharge.status === "order_creation_pending") {
    const wasUnknown = recharge.status === "order_creation_unknown";
    await Recharge.updateOne(
      { _id: recharge._id, status: { $in: ["order_creation_unknown", "order_creation_pending"] } },
      { $set: { providerOrderId: payment.providerOrderId, status: "awaiting_payment" }, $unset: { orderCreationLeaseToken: 1, orderCreationLeaseUntil: 1 } },
      { session },
    );
    if (wasUnknown) {
      await RechargeReconciliation.updateOne(
        { caseKey: `unknown_order:${String(recharge._id)}`, status: "open" },
        {
          $set: {
            status: "resolved",
            resolution: {
              at: new Date(),
              reason: "Provider payment event linked the order",
              evidence: `Verified payment ${payment.providerPaymentId} references order ${payment.providerOrderId}`,
            },
          },
          $push: {
            actions: {
              action: "provider_event",
              at: new Date(),
              reason: "Provider payment event linked the order",
              evidence: `Verified payment ${payment.providerPaymentId} references order ${payment.providerOrderId}`,
            },
          },
        },
        { session },
      );
    }
    recharge = await Recharge.findById(recharge._id).session(session).lean();
  }
  return recharge;
}

async function recordAttempt(
  recharge: Record<string, any>,
  payment: ProviderPaymentInput,
  nextStatus: "authorized" | "failed" | "captured",
  session: mongoose.ClientSession,
) {
  const prior = await RechargePayment.findOne({ provider: "razorpay", providerPaymentId: payment.providerPaymentId }).session(session).lean();
  if (prior && String(prior.rechargeId) !== String(recharge._id)) {
    await recordCase({
      caseKey: `payment_id_reused:${payment.providerPaymentId}:${String(recharge._id)}`,
      rechargeId: recharge._id,
      originalRechargeId: prior.rechargeId,
      type: "payment_id_reused",
      providerPaymentId: payment.providerPaymentId,
      providerOrderId: payment.providerOrderId,
      evidence: "A verified provider payment ID is already attached to another recharge",
    }, session);
    return { status: "reconciliation_required" as const, prior };
  }
  if (!prior) {
    const [created] = await RechargePayment.create([{
      provider: "razorpay",
      providerPaymentId: payment.providerPaymentId,
      rechargeId: recharge._id,
      providerOrderId: payment.providerOrderId,
      amountPaise: payment.amountPaise,
      currency: payment.currency,
      status: nextStatus,
      ...(nextStatus === "captured" ? { capturedAt: payment.capturedAt ?? new Date() } : {}),
      lastEventAt: new Date(),
    }], { session });
    return { status: created.status as "authorized" | "failed" | "captured", prior: created.toObject() };
  }

  if (prior.amountPaise !== payment.amountPaise || prior.currency !== payment.currency
    || prior.providerOrderId !== payment.providerOrderId) {
    await recordCase({
      caseKey: `payment_mismatch:${payment.providerPaymentId}:${String(recharge._id)}`,
      rechargeId: recharge._id,
      type: "payment_mismatch",
      providerPaymentId: payment.providerPaymentId,
      providerOrderId: payment.providerOrderId,
      evidence: `Observed amount ${payment.amountPaise} ${payment.currency} for provider order ${payment.providerOrderId}`,
    }, session);
    return { status: "reconciliation_required" as const, prior };
  }

  const current = prior.status;
  const shouldAdvance = current !== "captured" && current !== "reconciliation_required"
    && (nextStatus === "captured" || (current === "authorized" && nextStatus === "failed"));
  if (!shouldAdvance) return { status: current as "authorized" | "failed" | "captured" | "reconciliation_required", prior };
  const updated = await RechargePayment.findOneAndUpdate(
    { _id: prior._id, status: current },
    { $set: { status: nextStatus, lastEventAt: new Date(), ...(nextStatus === "captured" ? { capturedAt: payment.capturedAt ?? new Date() } : {}) } },
    { returnDocument: "after", session },
  ).lean();
  return { status: (updated?.status ?? current) as "authorized" | "failed" | "captured" | "reconciliation_required", prior: updated ?? prior };
}

async function processPayment(
  payment: ProviderPaymentInput,
  eventType: PaymentEventType,
  receipt: string | undefined,
  session: mongoose.ClientSession,
): Promise<{ outcome: PaymentOutcome; rechargeId?: mongoose.Types.ObjectId; paymentStatus?: string }> {
  const recharge = await resolveRecharge(payment, receipt, session);
  if (!recharge) return { outcome: "ignored" };
  if ((recharge.providerOrderId && recharge.providerOrderId !== payment.providerOrderId)
    || !Number.isSafeInteger(payment.amountPaise) || payment.amountPaise !== recharge.amountPaise || payment.currency !== "INR") {
    await recordCase({
      caseKey: `payment_mismatch:${payment.providerPaymentId}:${String(recharge._id)}`,
      rechargeId: recharge._id,
      type: "payment_mismatch",
      providerPaymentId: payment.providerPaymentId,
      providerOrderId: payment.providerOrderId,
      evidence: `Expected order ${recharge.providerOrderId ?? "unknown"}, amount ${recharge.amountPaise} INR; received order ${payment.providerOrderId}, amount ${payment.amountPaise} ${payment.currency}`,
    }, session);
    return { outcome: "reconciliation_required", rechargeId: recharge._id, paymentStatus: "reconciliation_required" };
  }

  const nextStatus = toPaymentStatus(eventType, payment);
  const recorded = await recordAttempt(recharge, payment, nextStatus, session);
  if (recorded.status === "reconciliation_required") {
    return { outcome: "reconciliation_required", rechargeId: recharge._id, paymentStatus: recorded.status };
  }
  if (nextStatus !== "captured" || recorded.status !== "captured") {
    return { outcome: "processed", rechargeId: recharge._id, paymentStatus: recorded.status };
  }
  const currentRecharge = await Recharge.findById(recharge._id).session(session).lean();
  if (!currentRecharge) return { outcome: "ignored" };
  if (currentRecharge.status === "abandoned") {
    await RechargePayment.updateOne(
      { provider: "razorpay", providerPaymentId: payment.providerPaymentId, rechargeId: recharge._id },
      { $set: { status: "reconciliation_required" } },
      { session },
    );
    await recordCase({
      caseKey: `late_capture_abandoned:${payment.providerPaymentId}:${String(recharge._id)}`,
      rechargeId: recharge._id,
      type: "late_capture_abandoned",
      providerPaymentId: payment.providerPaymentId,
      providerOrderId: payment.providerOrderId,
      evidence: "A captured payment arrived after the recharge was administratively abandoned; no wallet credit was issued",
    }, session);
    return { outcome: "reconciliation_required", rechargeId: recharge._id, paymentStatus: "reconciliation_required" };
  }
  if (currentRecharge.status === "settled") {
    if (currentRecharge.settledPaymentId === payment.providerPaymentId) {
      return { outcome: "processed", rechargeId: recharge._id, paymentStatus: "captured" };
    }
    await RechargePayment.updateOne(
      { provider: "razorpay", providerPaymentId: payment.providerPaymentId, rechargeId: recharge._id },
      { $set: { status: "reconciliation_required" } },
      { session },
    );
    await recordCase({
      caseKey: `duplicate_capture:${payment.providerPaymentId}:${String(recharge._id)}`,
      rechargeId: recharge._id,
      type: "duplicate_capture",
      providerPaymentId: payment.providerPaymentId,
      providerOrderId: payment.providerOrderId,
      evidence: `Recharge already settled using payment ${currentRecharge.settledPaymentId}`,
    }, session);
    return { outcome: "reconciliation_required", rechargeId: recharge._id, paymentStatus: "reconciliation_required" };
  }

  let bonusAmountPaise = 0;
  let redemptionId: mongoose.Types.ObjectId | undefined;
  const selectedOffer = await selectBestRechargeOffer(
    recharge.userId,
    recharge._id,
    recharge.amountPaise,
    session,
    new Date(),
  );
  if (selectedOffer) {
    const redemption = await recordOfferRedemption({
      ...selectedOffer,
      userId: String(recharge.userId),
      transactionType: "recharge",
      transactionId: recharge._id,
    }, session);
    bonusAmountPaise = redemption.redemption.snapshot.appliedAmountPaise;
    redemptionId = redemption.redemption._id;
  }
  const ledger = await recordRechargeCredits(
    recharge.userId,
    recharge._id,
    recharge.amountPaise,
    bonusAmountPaise,
    session,
    redemptionId,
  );
  const settled = await Recharge.findOneAndUpdate(
    { _id: recharge._id, status: { $in: ["awaiting_payment", "order_creation_unknown", "order_creation_pending"] } },
    { $set: {
      status: "settled",
      providerOrderId: payment.providerOrderId,
      settledPaymentId: payment.providerPaymentId,
      principalWalletTransactionId: ledger.principal._id,
      ...(ledger.bonus ? { bonusWalletTransactionId: ledger.bonus._id } : {}),
      ...(redemptionId ? { offerRedemptionId: redemptionId } : {}),
      bonusAmountPaise,
      settledAt: new Date(),
    }, $unset: { orderCreationLeaseToken: 1, orderCreationLeaseUntil: 1 } },
    { returnDocument: "after", session },
  ).lean();
  if (!settled) throw conflict("Recharge state changed during payment settlement");
  return { outcome: "processed", rechargeId: recharge._id, paymentStatus: "captured" };
}

export async function settleVerifiedCheckout(input: {
  rechargeId: string;
  userId: string;
  payment: RazorpayPayment;
}) {
  if (!mongoose.isValidObjectId(input.rechargeId)) {
    throw new AppError(404, API_ERROR_CODES.RECHARGE_NOT_FOUND, "Recharge not found");
  }
  const recharge = await Recharge.findOne({ _id: input.rechargeId, userId: input.userId }).lean();
  if (!recharge) throw new AppError(404, API_ERROR_CODES.RECHARGE_NOT_FOUND, "Recharge not found");
  if (!recharge.providerOrderId || recharge.providerOrderId !== input.payment.order_id) {
    throw conflict("Payment does not belong to this recharge order");
  }
  if (input.payment.amount !== recharge.amountPaise || input.payment.currency !== "INR") {
    throw conflict("Provider payment amount or currency does not match the recharge");
  }

  return runPaymentTransaction(input.payment.id, async (session) => processPayment({
    providerPaymentId: input.payment.id,
    providerOrderId: input.payment.order_id,
    amountPaise: input.payment.amount,
    currency: input.payment.currency,
    status: input.payment.status,
    ...(input.payment.captured ? { capturedAt: input.payment.created_at ? new Date(input.payment.created_at * 1000) : new Date() } : {}),
  }, input.payment.status === "captured" ? "payment.captured" : input.payment.status === "failed" ? "payment.failed" : "payment.authorized", undefined, session));
}

async function recordProviderOrderMismatch(
  recharge: Record<string, any>,
  providerOrderId: string,
  evidence: string,
  providerPaymentId?: string,
) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => recordCase({
      caseKey: `payment_mismatch:${providerPaymentId ?? `order:${providerOrderId}`}:${String(recharge._id)}`,
      rechargeId: recharge._id,
      type: "payment_mismatch",
      ...(providerPaymentId ? { providerPaymentId } : {}),
      providerOrderId,
      evidence,
    }, session));
  } finally {
    await session.endSession();
  }
}

/** Refreshes the authoritative provider attempts for one consumer-owned recharge. */
export async function reconcileRechargeProviderStatus(rechargeId: string, userId: string): Promise<RechargeProviderState> {
  if (!mongoose.isValidObjectId(rechargeId)) {
    throw new AppError(404, API_ERROR_CODES.RECHARGE_NOT_FOUND, "Recharge not found");
  }
  const recharge = await Recharge.findOne({ _id: rechargeId, userId }).lean();
  if (!recharge) throw new AppError(404, API_ERROR_CODES.RECHARGE_NOT_FOUND, "Recharge not found");
  if (recharge.status === "settled") return "settled";
  if (!recharge.providerOrderId) return "status_unavailable";

  const [providerOrder, payments] = await Promise.all([
    fetchRazorpayOrder(recharge.providerOrderId),
    fetchRazorpayOrderPayments(recharge.providerOrderId),
  ]);
  if (providerOrder.id !== recharge.providerOrderId || providerOrder.amount !== recharge.amountPaise || providerOrder.currency !== "INR") {
    await recordProviderOrderMismatch(
      recharge,
      providerOrder.id,
      `Expected order ${recharge.providerOrderId}, amount ${recharge.amountPaise} INR; provider returned order ${providerOrder.id}, amount ${providerOrder.amount} ${providerOrder.currency}`,
    );
    return "reconciliation_required";
  }
  if (!["created", "attempted", "paid"].includes(providerOrder.status ?? "")) {
    await recordProviderOrderMismatch(
      recharge,
      providerOrder.id,
      `Razorpay returned an unknown order status (${providerOrder.status ?? "missing"}) for the recharge`,
    );
    return "reconciliation_required";
  }

  const invalidPayments = payments.filter((payment) => payment.order_id !== recharge.providerOrderId
    || payment.amount !== recharge.amountPaise || payment.currency !== "INR"
    || !["created", "authorized", "failed", "captured", "refunded"].includes(payment.status));
  if (invalidPayments.length > 0) {
    for (const payment of invalidPayments) {
      await recordProviderOrderMismatch(
        recharge,
        payment.order_id,
        `Expected order ${recharge.providerOrderId}, amount ${recharge.amountPaise} INR; provider returned order ${payment.order_id}, amount ${payment.amount} ${payment.currency}, status ${payment.status}`,
        payment.id,
      );
    }
    return "reconciliation_required";
  }

  const orderedPayments = [...payments].sort((left, right) => (left.created_at ?? 0) - (right.created_at ?? 0));
  for (const payment of orderedPayments) {
    if (payment.status === "created") continue;
    if (payment.status === "refunded") {
      await recordProviderOrderMismatch(
        recharge,
        payment.order_id,
        `Razorpay payment ${payment.id} is refunded; the recharge requires reconciliation before another attempt`,
        payment.id,
      );
      continue;
    }
    const eventType = payment.status === "captured" ? "payment.captured"
      : payment.status === "failed" ? "payment.failed" : "payment.authorized";
    await runPaymentTransaction(payment.id, (session) => processPayment({
      providerPaymentId: payment.id,
      providerOrderId: payment.order_id,
      amountPaise: payment.amount,
      currency: payment.currency,
      status: payment.status,
      ...(payment.status === "captured" && payment.created_at ? { capturedAt: new Date(payment.created_at * 1000) } : {}),
    }, eventType, undefined, session));
  }

  if ((providerOrder.status === "paid" && !payments.some(({ status }) => status === "captured"))
    || (providerOrder.status === "attempted" && payments.length === 0)) {
    await recordProviderOrderMismatch(
      recharge,
      providerOrder.id,
      `Razorpay order status is ${providerOrder.status} but its payment list does not provide a matching captured or attempted payment record`,
    );
    return "reconciliation_required";
  }

  const [latest, attempts, openCases] = await Promise.all([
    Recharge.findById(recharge._id).lean(),
    RechargePayment.find({ rechargeId: recharge._id }).lean(),
    RechargeReconciliation.exists({ rechargeId: recharge._id, status: "open" }),
  ]);
  if (latest?.status === "settled") return "settled";
  if (latest?.status === "abandoned") return "reconciliation_required";
  if (openCases || attempts.some(({ status }) => status === "reconciliation_required")) return "reconciliation_required";
  if (attempts.some(({ status }) => status === "authorized")) return "authorized";
  if (attempts.some(({ status }) => status === "captured")) return "reconciliation_required";
  if (attempts.some(({ status }) => status === "failed")) return "failed";
  return "not_attempted";
}

export async function verifyCheckoutAndSettle(input: {
  rechargeId: string;
  userId: string;
  submittedOrderId: string;
  paymentId: string;
  signature: string;
}) {
  if (!mongoose.isValidObjectId(input.rechargeId)) {
    throw new AppError(404, API_ERROR_CODES.RECHARGE_NOT_FOUND, "Recharge not found");
  }
  const recharge = await Recharge.findOne({ _id: input.rechargeId, userId: input.userId }).lean();
  if (!recharge) throw new AppError(404, API_ERROR_CODES.RECHARGE_NOT_FOUND, "Recharge not found");
  if (!recharge.providerOrderId || recharge.providerOrderId !== input.submittedOrderId) {
    throw conflict("Checkout order does not match this recharge");
  }
  const secret = env.RAZORPAY_KEY_SECRET;
  if (!secret || !verifyCheckoutSignature(recharge.providerOrderId, input.paymentId, input.signature, secret)) {
    throw new AppError(401, API_ERROR_CODES.PAYMENT_SIGNATURE_INVALID, "Checkout payment signature is invalid");
  }
  const payment = await fetchRazorpayPayment(input.paymentId);
  if (payment.order_id !== recharge.providerOrderId) {
    await recordVerifiedPaymentMismatch(recharge, payment);
    throw conflict("Provider payment is associated with a different order");
  }
  if (payment.status === "refunded") {
    throw new AppError(409, API_ERROR_CODES.PAYMENT_NOT_CAPTURED, "A refunded payment cannot settle a recharge");
  }
  const settlement = await settleVerifiedCheckout({ rechargeId: input.rechargeId, userId: input.userId, payment });
  const updatedRecharge = await Recharge.findOne({ _id: recharge._id, userId: input.userId }).lean();
  return { ...settlement, recharge: updatedRecharge };
}

async function recordVerifiedPaymentMismatch(recharge: Record<string, any>, payment: RazorpayPayment) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const prior = await RechargePayment.findOne({ provider: "razorpay", providerPaymentId: payment.id }).session(session).lean();
      await recordCase({
        caseKey: prior && String(prior.rechargeId) !== String(recharge._id)
          ? `payment_id_reused:${payment.id}:${String(recharge._id)}`
          : `payment_mismatch:${payment.id}:${String(recharge._id)}`,
        rechargeId: recharge._id,
        ...(prior && String(prior.rechargeId) !== String(recharge._id) ? { originalRechargeId: prior.rechargeId, type: "payment_id_reused" as const } : { type: "payment_mismatch" as const }),
        providerPaymentId: payment.id,
        providerOrderId: payment.order_id,
        evidence: `Verified checkout payment references order ${payment.order_id}, expected ${recharge.providerOrderId}`,
      }, session);
    });
  } finally {
    await session.endSession();
  }
}

async function runPaymentTransaction<T>(retryKey: string, operation: (session: mongoose.ClientSession) => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const session = await mongoose.startSession();
    try {
      return await session.withTransaction(async () => operation(session)) as T;
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === 11000 && attempt < 2) continue;
      const isOfferRace = error instanceof AppError
        && [API_ERROR_CODES.OFFER_USAGE_LIMIT_REACHED, API_ERROR_CODES.OFFER_NEW_SUBSCRIBER_ALREADY_USED,
          API_ERROR_CODES.OFFER_NOT_ELIGIBLE, API_ERROR_CODES.OFFER_REDEMPTION_CONFLICT].includes(error.code as never);
      if (!isOfferRace || attempt === 2) throw error;
    } finally {
      await session.endSession();
    }
  }
  throw conflict(`Payment ${retryKey} could not be settled after offer eligibility changed`);
}

export async function processRazorpayWebhook(input: {
  eventId: string;
  eventType: string;
  payment?: ProviderPaymentInput;
  receipt?: string;
}) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const session = await mongoose.startSession();
    try {
      const result = await session.withTransaction(async () => {
        const existingEvent = await PaymentWebhookEvent.findOne({ provider: "razorpay", eventId: input.eventId }).session(session).lean();
        if (existingEvent) return { duplicate: true, outcome: existingEvent.outcome };
        let processed: { outcome: PaymentOutcome; rechargeId?: mongoose.Types.ObjectId; paymentStatus?: string } = { outcome: "ignored" };
        if (input.payment && ["payment.authorized", "payment.failed", "payment.captured"].includes(input.eventType)) {
          processed = await processPayment(input.payment, input.eventType, input.receipt, session);
        }
        await PaymentWebhookEvent.create([{
          provider: "razorpay", eventId: input.eventId, eventType: input.eventType,
          ...(input.payment ? { providerPaymentId: input.payment.providerPaymentId, providerOrderId: input.payment.providerOrderId } : {}),
          outcome: processed.outcome, receivedAt: new Date(), processedAt: new Date(),
        }], { session });
        return { duplicate: false, ...processed };
      });
      return result;
    } catch (error) {
      const retryable = (typeof error === "object" && error !== null && "code" in error && error.code === 11000)
        || (error instanceof AppError && [API_ERROR_CODES.OFFER_USAGE_LIMIT_REACHED, API_ERROR_CODES.OFFER_NEW_SUBSCRIBER_ALREADY_USED,
          API_ERROR_CODES.OFFER_NOT_ELIGIBLE, API_ERROR_CODES.OFFER_REDEMPTION_CONFLICT].includes(error.code as never));
      if (retryable && attempt < 2) continue;
      throw error;
    } finally {
      await session.endSession();
    }
  }
  throw conflict("Webhook event could not be processed");
}

export function providerPaymentFromEvent(input: Record<string, any>): ProviderPaymentInput | undefined {
  const entity = input.payload?.payment?.entity;
  if (!entity || typeof entity.id !== "string" || typeof entity.order_id !== "string"
    || !Number.isSafeInteger(entity.amount) || typeof entity.currency !== "string") return undefined;
  const status: RazorpayPayment["status"] = entity.status === "captured" ? "captured"
    : entity.status === "failed" ? "failed" : "authorized";
  return {
    providerPaymentId: entity.id,
    providerOrderId: entity.order_id,
    amountPaise: entity.amount,
    currency: entity.currency,
    status,
    ...(typeof entity.created_at === "number" ? { capturedAt: new Date(entity.created_at * 1000) } : {}),
  };
}

export function providerReceiptFromEvent(input: Record<string, any>): string | undefined {
  const receipt = input.payload?.order?.entity?.receipt;
  return typeof receipt === "string" ? receipt : undefined;
}

export async function listRechargeReconciliations() {
  return RechargeReconciliation.find().sort({ createdAt: -1 }).lean();
}


export async function getRechargeRedemption(rechargeId: mongoose.Types.ObjectId) {
  return OfferRedemption.findOne({ transactionType: "recharge", transactionId: rechargeId }).lean();
}
