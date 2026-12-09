import mongoose from "mongoose";
import { randomUUID, createHash } from "node:crypto";
import { API_ERROR_CODES, type RechargeContract, type RechargeProviderStatusContract, type RechargeReconciliationContract } from "@worli-dairy/shared";
import { env } from "../../config/env";
import { AppError } from "../../middleware/error-handler";
import { User } from "../users/user.model";
import { findRazorpayOrdersByReceipt, createRazorpayOrder, getRazorpayPublicKeyId } from "./razorpay.client";
import { Recharge } from "./recharge.model";
import { RechargeReconciliation } from "./recharge-reconciliation.model";
import { reconcileRechargeProviderStatus } from "./settlement.service";

const ORDER_CREATION_LEASE_MS = 30_000;
const ORDER_RECEIPT_LOOKUP_ATTEMPTS = 3;

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

function notFound(): AppError {
  return new AppError(404, API_ERROR_CODES.RECHARGE_NOT_FOUND, "Recharge not found");
}

function toRechargeDto(recharge: Record<string, any>): RechargeContract {
  return {
    id: String(recharge._id),
    amountPaise: recharge.amountPaise,
    currency: "INR",
    status: recharge.status,
    ...(recharge.providerOrderId ? { razorpayOrderId: recharge.providerOrderId } : {}),
    ...(recharge.settledPaymentId ? { settledPaymentId: recharge.settledPaymentId } : {}),
    ...(recharge.settledAt ? { settledAt: new Date(recharge.settledAt).toISOString() } : {}),
    ...(recharge.status === "settled" ? { principalAmountPaise: recharge.amountPaise } : {}),
    ...(recharge.status === "settled" ? { bonusAmountPaise: recharge.bonusAmountPaise ?? 0 } : {}),
    createdAt: new Date(recharge.createdAt).toISOString(),
  };
}

async function ensureOrderCase(rechargeId: mongoose.Types.ObjectId, session?: mongoose.ClientSession) {
  const caseKey = `unknown_order:${String(rechargeId)}`;
  try {
    await RechargeReconciliation.updateOne(
      { caseKey },
      { $setOnInsert: { caseKey, rechargeId, type: "unknown_order", status: "open", actions: [] } },
      { upsert: true, setDefaultsOnInsert: true, ...(session ? { session } : {}) },
    );
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
  }
}

async function markOrderCreationUnknown(
  rechargeId: mongoose.Types.ObjectId,
  observedLeaseToken: string | undefined,
  observedLeaseUntil: Date,
) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await Recharge.updateOne(
        {
          _id: rechargeId,
          status: "order_creation_pending",
          orderCreationLeaseUntil: observedLeaseUntil,
          ...(observedLeaseToken ? { orderCreationLeaseToken: observedLeaseToken } : { orderCreationLeaseToken: { $exists: false } }),
        },
        { $set: { status: "order_creation_unknown" }, $unset: { orderCreationLeaseToken: 1, orderCreationLeaseUntil: 1 } },
        { session },
      );
      const current = await Recharge.findById(rechargeId).session(session).lean();
      if (current?.status === "order_creation_unknown") await ensureOrderCase(rechargeId, session);
    });
  } finally {
    await session.endSession();
  }
}

async function findExactOrderAfterAmbiguousCreate(receipt: string, amountPaise: number) {
  for (let attempt = 0; attempt < ORDER_RECEIPT_LOOKUP_ATTEMPTS; attempt += 1) {
    try {
      const matches = (await findRazorpayOrdersByReceipt(receipt)).filter((order) => order.receipt === receipt);
      const exact = matches.filter((order) => order.amount === amountPaise && order.currency === "INR");
      if (matches.length === 1 && exact.length === 1) return exact[0];
    } catch {
      // Provider lookup failures remain recoverable through Admin reconciliation.
    }
    if (attempt + 1 < ORDER_RECEIPT_LOOKUP_ATTEMPTS) {
      await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
    }
  }
  return null;
}

async function linkOrderForObservedLease(
  rechargeId: mongoose.Types.ObjectId,
  leaseToken: string,
  leaseUntil: Date,
  providerOrderId: string,
) {
  return Recharge.findOneAndUpdate(
    {
      _id: rechargeId,
      status: "order_creation_pending",
      orderCreationLeaseToken: leaseToken,
      orderCreationLeaseUntil: leaseUntil,
    },
    { $set: { providerOrderId, status: "awaiting_payment" }, $unset: { orderCreationLeaseToken: 1, orderCreationLeaseUntil: 1 } },
    { returnDocument: "after" },
  ).lean();
}

function isOrderCreationPending(status: string | undefined): boolean {
  return status === "order_creation_pending" || status === "order_creation_unknown";
}

export async function createRecharge(userId: string, input: { amountPaise: number; idempotencyKey: string }) {
  if (!Number.isSafeInteger(input.amountPaise) || input.amountPaise < env.RECHARGE_MIN_AMOUNT_PAISE
    || input.amountPaise > env.RECHARGE_MAX_AMOUNT_PAISE) {
    throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Recharge amount is outside the configured limits");
  }
  const user = await User.findOne({ _id: userId, role: "consumer", isActive: true }).select("_id").lean();
  if (!user) throw new AppError(404, API_ERROR_CODES.NOT_FOUND, "Consumer not found");
  const keyId = getRazorpayPublicKeyId();
  const requestHash = createHash("sha256").update(JSON.stringify({ amountPaise: input.amountPaise, currency: "INR" })).digest("hex");

  let recharge = await Recharge.findOne({ userId, idempotencyKey: input.idempotencyKey })
    .select("+orderCreationLeaseToken +orderCreationLeaseUntil")
    .lean();
  if (!recharge) {
    const id = new mongoose.Types.ObjectId();
    try {
      recharge = await Recharge.create({
        _id: id,
        userId,
        amountPaise: input.amountPaise,
        currency: "INR",
        idempotencyKey: input.idempotencyKey,
        requestHash,
        receipt: `worli_${String(id)}`,
        status: "order_creation_pending",
      });
      recharge = recharge.toObject();
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      recharge = await Recharge.findOne({ userId, idempotencyKey: input.idempotencyKey })
        .select("+orderCreationLeaseToken +orderCreationLeaseUntil")
        .lean();
      if (!recharge) throw error;
    }
  }
  if (recharge.requestHash !== requestHash) {
    throw new AppError(409, API_ERROR_CODES.IDEMPOTENCY_KEY_CONFLICT, "Recharge idempotency key was used with a different amount");
  }
  if (recharge.status !== "order_creation_pending") {
    return { recharge: toRechargeDto(recharge), razorpayKeyId: keyId, created: false, pending: recharge.status === "order_creation_unknown" };
  }

  const now = new Date();
  if (recharge.orderCreationLeaseUntil && new Date(recharge.orderCreationLeaseUntil).getTime() <= now.getTime()) {
    if (recharge.orderCreationLeaseToken) {
      const recoveredOrder = await findExactOrderAfterAmbiguousCreate(recharge.receipt, recharge.amountPaise);
      if (recoveredOrder) {
        const recovered = await linkOrderForObservedLease(
          recharge._id,
          recharge.orderCreationLeaseToken,
          recharge.orderCreationLeaseUntil,
          recoveredOrder.id,
        );
        if (recovered) return { recharge: toRechargeDto(recovered), razorpayKeyId: keyId, created: false, pending: false };
      }
    }
    if (recharge.orderCreationLeaseUntil) {
      await markOrderCreationUnknown(recharge._id, recharge.orderCreationLeaseToken, recharge.orderCreationLeaseUntil);
    }
    const current = await Recharge.findById(recharge._id).lean();
    return {
      recharge: toRechargeDto(current ?? recharge),
      razorpayKeyId: keyId,
      created: false,
      pending: isOrderCreationPending(current?.status ?? recharge.status),
    };
  }
  const token = randomUUID();
  const claimed = await Recharge.findOneAndUpdate(
    {
      _id: recharge._id,
      status: "order_creation_pending",
      $or: [{ orderCreationLeaseUntil: { $exists: false } }, { orderCreationLeaseUntil: { $lte: now } }],
    },
    { $set: { orderCreationLeaseToken: token, orderCreationLeaseUntil: new Date(now.getTime() + ORDER_CREATION_LEASE_MS) } },
    { returnDocument: "after" },
  ).select("+orderCreationLeaseToken +orderCreationLeaseUntil").lean();
  if (!claimed) {
    const current = await Recharge.findById(recharge._id).lean();
    return { recharge: toRechargeDto(current ?? recharge), razorpayKeyId: keyId, created: false, pending: true };
  }

  try {
    const providerOrder = await createRazorpayOrder({ amountPaise: claimed.amountPaise, receipt: claimed.receipt });
    if (providerOrder.amount !== claimed.amountPaise || providerOrder.currency !== "INR" || providerOrder.receipt !== claimed.receipt) {
      throw new Error("Razorpay order did not match the persisted recharge");
    }
    const saved = await linkOrderForObservedLease(claimed._id, token, claimed.orderCreationLeaseUntil, providerOrder.id);
    if (!saved) {
      const latest = await Recharge.findById(claimed._id).lean();
      if (latest?.status === "order_creation_unknown") await ensureOrderCase(claimed._id);
      return { recharge: toRechargeDto(latest ?? claimed), razorpayKeyId: keyId, created: false, pending: true };
    }
    return { recharge: toRechargeDto(saved), razorpayKeyId: keyId, created: true, pending: false };
  } catch {
    const recoveredOrder = await findExactOrderAfterAmbiguousCreate(claimed.receipt, claimed.amountPaise);
    if (recoveredOrder) {
      const recovered = await linkOrderForObservedLease(claimed._id, token, claimed.orderCreationLeaseUntil, recoveredOrder.id);
      if (recovered) return { recharge: toRechargeDto(recovered), razorpayKeyId: keyId, created: true, pending: false };
    }
    await markOrderCreationUnknown(claimed._id, token, claimed.orderCreationLeaseUntil);
    const latest = await Recharge.findById(claimed._id).lean();
    return {
      recharge: toRechargeDto(latest ?? claimed),
      razorpayKeyId: keyId,
      created: false,
      pending: isOrderCreationPending(latest?.status ?? claimed.status),
    };
  }
}

export async function getRecharge(userId: string, rechargeId: string) {
  if (!mongoose.isValidObjectId(rechargeId)) throw notFound();
  const recharge = await Recharge.findOne({ _id: rechargeId, userId }).lean();
  if (!recharge) throw notFound();
  return toRechargeDto(recharge);
}

export async function refreshRechargePaymentStatus(userId: string, rechargeId: string): Promise<RechargeProviderStatusContract> {
  if (!mongoose.isValidObjectId(rechargeId)) throw notFound();
  const existing = await Recharge.findOne({ _id: rechargeId, userId }).lean();
  if (!existing) throw notFound();
  const paymentState = await reconcileRechargeProviderStatus(rechargeId, userId);
  const recharge = await Recharge.findOne({ _id: rechargeId, userId }).lean();
  if (!recharge) throw notFound();
  return {
    recharge: toRechargeDto(recharge),
    paymentState,
    ...(paymentState === "not_attempted" || paymentState === "failed" ? { razorpayKeyId: getRazorpayPublicKeyId() } : {}),
  };
}

export async function listRecharges(userId: string) {
  const rows = await Recharge.find({ userId }).sort({ createdAt: -1, _id: -1 }).lean();
  return rows.map(toRechargeDto);
}

export async function getAdminReconciliationQueue(): Promise<RechargeReconciliationContract[]> {
  const rows = await RechargeReconciliation.find({ status: "open" }).sort({ createdAt: 1, _id: 1 }).lean();
  return rows.map((row) => ({
    id: String(row._id), rechargeId: String(row.rechargeId), type: row.type, status: row.status,
    ...(row.providerPaymentId ? { providerPaymentId: row.providerPaymentId } : {}),
    ...(row.providerOrderId ? { providerOrderId: row.providerOrderId } : {}),
    createdAt: new Date(row.createdAt).toISOString(),
  }));
}

export async function reconcileRechargeOrder(rechargeId: string, adminId: string, reason: string, evidence: string) {
  if (!mongoose.isValidObjectId(rechargeId)) throw notFound();
  const recharge = await Recharge.findById(rechargeId).lean();
  if (!recharge || recharge.status !== "order_creation_unknown") {
    throw new AppError(409, API_ERROR_CODES.RECHARGE_CONFLICT, "Recharge is not awaiting provider order reconciliation");
  }
  const matches = (await findRazorpayOrdersByReceipt(recharge.receipt))
    .filter((order) => order.receipt === recharge.receipt);
  const exact = matches.filter((order) => order.amount === recharge.amountPaise && order.currency === "INR");
  const now = new Date();
  const caseKey = `unknown_order:${String(recharge._id)}`;
  if (exact.length === 1 && matches.length === 1) {
    const session = await mongoose.startSession();
    try {
      const linked = await session.withTransaction(async () => {
        const updated = await Recharge.findOneAndUpdate(
          { _id: recharge._id, status: "order_creation_unknown", $or: [{ providerOrderId: { $exists: false } }, { providerOrderId: exact[0].id }] },
          { $set: { providerOrderId: exact[0].id, status: "awaiting_payment" } },
          { returnDocument: "after", session },
        ).lean();
        if (!updated) throw new AppError(409, API_ERROR_CODES.RECHARGE_CONFLICT, "Recharge changed during provider order reconciliation");
        const action = await RechargeReconciliation.updateOne(
          { caseKey, status: "open" },
          { $push: { actions: { actorId: adminId, action: "order_linked", at: now, reason, evidence: `${evidence}; Razorpay order ${exact[0].id}` } },
            $set: { status: "resolved", resolution: { actorId: adminId, at: now, reason, evidence } } },
          { session },
        );
        if (action.modifiedCount !== 1) throw new AppError(409, API_ERROR_CODES.RECHARGE_CONFLICT, "Order reconciliation case is no longer open");
        return updated;
      });
      if (!linked) throw new Error("Order reconciliation transaction did not complete");
      return toRechargeDto(linked);
    } finally {
      await session.endSession();
    }
  }
  await ensureOrderCase(recharge._id);
  await RechargeReconciliation.updateOne(
    { caseKey, status: "open" },
    { $push: { actions: { actorId: adminId, action: "lookup", at: now, reason, evidence: matches.length ? `${evidence}; provider returned non-matching order data` : `${evidence}; no receipt match returned` } } },
  );
  return toRechargeDto(recharge);
}

export async function abandonUnknownRecharge(rechargeId: string, adminId: string, reason: string, evidence: string) {
  if (!mongoose.isValidObjectId(rechargeId)) throw notFound();
  const now = new Date();
  const session = await mongoose.startSession();
  let recharge: Record<string, any> | null = null;
  try {
    await session.withTransaction(async () => {
      recharge = await Recharge.findOneAndUpdate(
        { _id: rechargeId, status: "order_creation_unknown" },
        { $set: { status: "abandoned" } },
        { returnDocument: "after", session },
      ).lean();
      if (!recharge) throw new AppError(409, API_ERROR_CODES.RECHARGE_CONFLICT, "Only an unknown-order recharge can be abandoned");
      const action = await RechargeReconciliation.updateOne(
        { caseKey: `unknown_order:${String(recharge._id)}`, status: "open" },
        { $push: { actions: { actorId: adminId, action: "abandoned", at: now, reason, evidence } },
          $set: { status: "resolved", resolution: { actorId: adminId, at: now, reason, evidence } } },
        { session },
      );
      if (action.modifiedCount !== 1) throw new AppError(409, API_ERROR_CODES.RECHARGE_CONFLICT, "Order reconciliation case is no longer open");
    });
  } finally {
    await session.endSession();
  }
  if (!recharge) throw new Error("Recharge abandonment transaction did not complete");
  return toRechargeDto(recharge);
}

export async function resolveRechargeReconciliation(caseId: string, adminId: string, reason: string, evidence: string) {
  if (!mongoose.isValidObjectId(caseId)) throw new AppError(404, API_ERROR_CODES.RECHARGE_NOT_FOUND, "Reconciliation case not found");
  const now = new Date();
  const reconciliation = await RechargeReconciliation.findOneAndUpdate(
    { _id: caseId, status: "open", type: { $in: ["duplicate_capture", "payment_id_reused", "payment_mismatch", "late_capture_abandoned"] } },
    {
      $set: { status: "resolved", resolution: { actorId: adminId, at: now, reason, evidence } },
      $push: { actions: { actorId: adminId, action: "resolved", at: now, reason, evidence } },
    },
    { returnDocument: "after" },
  ).lean();
  if (!reconciliation) throw new AppError(409, API_ERROR_CODES.RECHARGE_CONFLICT, "Reconciliation case is not open or cannot be resolved");
  return {
    id: String(reconciliation._id), rechargeId: String(reconciliation.rechargeId), type: reconciliation.type,
    status: reconciliation.status, ...(reconciliation.providerPaymentId ? { providerPaymentId: reconciliation.providerPaymentId } : {}),
    ...(reconciliation.providerOrderId ? { providerOrderId: reconciliation.providerOrderId } : {}),
    createdAt: new Date(reconciliation.createdAt).toISOString(),
    resolution: { actorId: String(adminId), at: now.toISOString(), reason, evidence },
  };
}
