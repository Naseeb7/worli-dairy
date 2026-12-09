import mongoose from "mongoose";
import { API_ERROR_CODES } from "@worli-dairy/shared";
import { User } from "../users/user.model";
import { AppError } from "../../middleware/error-handler";
import { Wallet, WalletTransaction, type WalletTransactionRecord } from "./wallet.model";

export type WalletAdjustment = {
  type: "credit" | "debit";
  amountPaise: number;
  reason: string;
  idempotencyKey: string;
};

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

function sameAdjustment(transaction: WalletTransactionRecord, input: WalletAdjustment): boolean {
  return transaction.type === `admin_${input.type}`
    && transaction.amountPaise === input.amountPaise
    && transaction.reason === input.reason;
}

function assertSameAdjustment(transaction: WalletTransactionRecord, input: WalletAdjustment): void {
  if (!sameAdjustment(transaction, input)) {
    throw new AppError(409, API_ERROR_CODES.IDEMPOTENCY_KEY_CONFLICT, "Idempotency key was already used for a different adjustment");
  }
}

async function requireConsumer(userId: string): Promise<void> {
  const user = await User.findById(userId).select("_id role").lean();
  if (!user || user.role !== "consumer") {
    throw new AppError(404, API_ERROR_CODES.NOT_FOUND, "Consumer not found");
  }
}

async function getOrCreateWallet(userId: string, session?: mongoose.ClientSession) {
  try {
    return await Wallet.findOneAndUpdate(
      { userId },
      { $setOnInsert: { userId, balancePaise: 0 } },
      { returnDocument: "after", upsert: true, setDefaultsOnInsert: true, ...(session ? { session } : {}) },
    ).lean();
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    let query = Wallet.findOne({ userId });
    if (session) query = query.session(session);
    const existing = await query.lean();
    if (!existing) throw error;
    return existing;
  }
}

export async function recordDeliveryDebit(
  userId: mongoose.Types.ObjectId,
  orderId: mongoose.Types.ObjectId,
  amountPaise: number,
  session: mongoose.ClientSession,
  pricing?: { subtotalAmountPaise: number; discountAmountPaise: number; offerRedemptionId?: mongoose.Types.ObjectId },
) {
  const idempotencyKey = `delivery:${String(orderId)}`;
  const existing = await WalletTransaction.findOne({ userId, idempotencyKey }).session(session).lean();
  if (existing) {
    if (existing.type !== "delivery_debit" || existing.amountPaise !== amountPaise
      || (pricing && (existing.subtotalAmountPaise !== pricing.subtotalAmountPaise
        || existing.discountAmountPaise !== pricing.discountAmountPaise
        || String(existing.offerRedemptionId ?? "") !== String(pricing.offerRedemptionId ?? "")))) {
      throw new AppError(409, API_ERROR_CODES.IDEMPOTENCY_KEY_CONFLICT, "Delivery debit key conflicts with an existing wallet transaction");
    }
    return { transaction: existing, replayed: true };
  }

  const wallet = await getOrCreateWallet(String(userId), session);
  if (!wallet) throw new Error("Wallet could not be initialized for delivery settlement");
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw new AppError(409, API_ERROR_CODES.WALLET_BALANCE_LIMIT_EXCEEDED, "Order amount is outside the supported wallet range");
  }
  const lowestAllowedBalance = Number.MIN_SAFE_INTEGER + amountPaise;
  if (!Number.isSafeInteger(lowestAllowedBalance)) {
    throw new AppError(409, API_ERROR_CODES.WALLET_BALANCE_LIMIT_EXCEEDED, "Delivery would exceed the safe wallet balance range");
  }

  const updatedWallet = await Wallet.findOneAndUpdate(
    { _id: wallet._id, balancePaise: { $gte: lowestAllowedBalance, $lte: Number.MAX_SAFE_INTEGER } },
    { $inc: { balancePaise: -amountPaise } },
    { returnDocument: "after", session, runValidators: true },
  ).lean();
  if (!updatedWallet || !Number.isSafeInteger(updatedWallet.balancePaise)) {
    throw new AppError(409, API_ERROR_CODES.WALLET_BALANCE_LIMIT_EXCEEDED, "Delivery would exceed the safe wallet balance range");
  }

  const [transaction] = await WalletTransaction.create([{
    userId,
    walletId: updatedWallet._id,
    type: "delivery_debit",
    orderId,
    ...(pricing ? { subtotalAmountPaise: pricing.subtotalAmountPaise, discountAmountPaise: pricing.discountAmountPaise,
      ...(pricing.offerRedemptionId ? { offerRedemptionId: pricing.offerRedemptionId } : {}) } : {}),
    amountPaise,
    balanceDeltaPaise: -amountPaise,
    balanceAfterPaise: updatedWallet.balancePaise,
    reason: `Successful delivery for order ${String(orderId)}`,
    idempotencyKey,
  }], { session });
  return { transaction: transaction.toObject(), replayed: false };
}

export async function recordRechargeCredits(
  userId: mongoose.Types.ObjectId,
  rechargeId: mongoose.Types.ObjectId,
  principalAmountPaise: number,
  bonusAmountPaise: number,
  session: mongoose.ClientSession,
  offerRedemptionId?: mongoose.Types.ObjectId,
) {
  if (!Number.isSafeInteger(principalAmountPaise) || principalAmountPaise <= 0
    || !Number.isSafeInteger(bonusAmountPaise) || bonusAmountPaise < 0) {
    throw new AppError(409, API_ERROR_CODES.WALLET_BALANCE_LIMIT_EXCEEDED, "Recharge credit is outside the supported safe integer range");
  }
  const principalKey = `recharge:${String(rechargeId)}:principal`;
  const bonusKey = `recharge:${String(rechargeId)}:bonus`;
  const existingPrincipal = await WalletTransaction.findOne({ userId, idempotencyKey: principalKey }).session(session).lean();
  const existingBonus = await WalletTransaction.findOne({ userId, idempotencyKey: bonusKey }).session(session).lean();
  if (existingPrincipal || existingBonus) {
    if (existingPrincipal?.type !== "recharge_principal_credit"
      || existingPrincipal.amountPaise !== principalAmountPaise
      || String(existingPrincipal.rechargeId) !== String(rechargeId)
      || (bonusAmountPaise > 0 && (existingBonus?.type !== "recharge_bonus_credit"
        || existingBonus.amountPaise !== bonusAmountPaise || String(existingBonus.rechargeId) !== String(rechargeId)
        || String(existingBonus.offerRedemptionId ?? "") !== String(offerRedemptionId ?? "")))
      || (bonusAmountPaise === 0 && existingBonus)) {
      throw new AppError(409, API_ERROR_CODES.IDEMPOTENCY_KEY_CONFLICT, "Recharge ledger entries conflict with the settled payment");
    }
    return { principal: existingPrincipal, bonus: existingBonus, replayed: true };
  }

  const wallet = await getOrCreateWallet(String(userId), session);
  if (!wallet) throw new Error("Wallet could not be initialized for recharge settlement");
  const principalWallet = await Wallet.findOneAndUpdate(
    { _id: wallet._id, balancePaise: { $gte: Number.MIN_SAFE_INTEGER, $lte: Number.MAX_SAFE_INTEGER - principalAmountPaise } },
    { $inc: { balancePaise: principalAmountPaise } },
    { returnDocument: "after", session, runValidators: true },
  ).lean();
  if (!principalWallet || !Number.isSafeInteger(principalWallet.balancePaise)) {
    throw new AppError(409, API_ERROR_CODES.WALLET_BALANCE_LIMIT_EXCEEDED, "Recharge would exceed the safe wallet balance range");
  }
  const [principal] = await WalletTransaction.create([{
    userId, walletId: principalWallet._id, rechargeId, type: "recharge_principal_credit",
    amountPaise: principalAmountPaise, balanceDeltaPaise: principalAmountPaise,
    balanceAfterPaise: principalWallet.balancePaise, reason: `Captured recharge principal ${String(rechargeId)}`,
    idempotencyKey: principalKey,
  }], { session });

  let bonus: WalletTransactionRecord | undefined;
  if (bonusAmountPaise > 0) {
    const bonusWallet = await Wallet.findOneAndUpdate(
      { _id: wallet._id, balancePaise: { $gte: Number.MIN_SAFE_INTEGER, $lte: Number.MAX_SAFE_INTEGER - bonusAmountPaise } },
      { $inc: { balancePaise: bonusAmountPaise } },
      { returnDocument: "after", session, runValidators: true },
    ).lean();
    if (!bonusWallet || !Number.isSafeInteger(bonusWallet.balancePaise)) {
      throw new AppError(409, API_ERROR_CODES.WALLET_BALANCE_LIMIT_EXCEEDED, "Recharge bonus would exceed the safe wallet balance range");
    }
    const [bonusTransaction] = await WalletTransaction.create([{
      userId, walletId: bonusWallet._id, rechargeId, type: "recharge_bonus_credit",
      ...(offerRedemptionId ? { offerRedemptionId } : {}),
      amountPaise: bonusAmountPaise, balanceDeltaPaise: bonusAmountPaise,
      balanceAfterPaise: bonusWallet.balancePaise, reason: `Recharge promotional bonus ${String(rechargeId)}`,
      idempotencyKey: bonusKey,
    }], { session });
    bonus = bonusTransaction.toObject() as WalletTransactionRecord;
  }
  return { principal: principal.toObject() as WalletTransactionRecord, bonus, replayed: false };
}

export async function recordRewardCredit(
  userId: mongoose.Types.ObjectId,
  milestoneDays: number,
  amountPaise: number,
  session: mongoose.ClientSession,
) {
  const idempotencyKey = `reward:${String(userId)}:${milestoneDays}`;
  const existing = await WalletTransaction.findOne({ userId, idempotencyKey }).session(session).lean();
  if (existing) {
    if (existing.type !== "reward_credit" || existing.amountPaise !== amountPaise) {
      throw new AppError(409, API_ERROR_CODES.IDEMPOTENCY_KEY_CONFLICT, "Reward credit conflicts with the existing milestone transaction");
    }
    return existing;
  }
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw new AppError(409, API_ERROR_CODES.WALLET_BALANCE_LIMIT_EXCEEDED, "Reward credit is outside the supported safe integer range");
  }
  const wallet = await getOrCreateWallet(String(userId), session);
  if (!wallet) throw new Error("Wallet could not be initialized for reward issuance");
  const updated = await Wallet.findOneAndUpdate(
    { _id: wallet._id, balancePaise: { $gte: Number.MIN_SAFE_INTEGER, $lte: Number.MAX_SAFE_INTEGER - amountPaise } },
    { $inc: { balancePaise: amountPaise } },
    { returnDocument: "after", session, runValidators: true },
  ).lean();
  if (!updated) throw new AppError(409, API_ERROR_CODES.WALLET_BALANCE_LIMIT_EXCEEDED, "Reward credit would exceed the safe wallet balance range");
  const [transaction] = await WalletTransaction.create([{
    userId, walletId: updated._id, type: "reward_credit", amountPaise,
    balanceDeltaPaise: amountPaise, balanceAfterPaise: updated.balancePaise,
    reason: `${milestoneDays}-day delivery streak milestone reward`, idempotencyKey,
  }], { session });
  return transaction.toObject() as WalletTransactionRecord;
}

export async function getWallet(userId: string) {
  const wallet = await getOrCreateWallet(userId);
  return { balancePaise: wallet.balancePaise };
}

export async function listWalletTransactions(userId: string) {
  return WalletTransaction.find({ userId }).sort({ createdAt: -1, _id: -1 }).lean();
}

export async function adjustWallet(userId: string, input: WalletAdjustment): Promise<{
  transaction: WalletTransactionRecord;
  replayed: boolean;
}> {
  await requireConsumer(userId);

  const prior = await WalletTransaction.findOne({ userId, idempotencyKey: input.idempotencyKey }).lean();
  if (prior) {
    assertSameAdjustment(prior, input);
    return { transaction: prior, replayed: true };
  }

  let wallet = await Wallet.findOne({ userId }).lean();
  if (!wallet && input.type === "debit") {
    throw new AppError(409, API_ERROR_CODES.WALLET_INSUFFICIENT_BALANCE, "Wallet balance is insufficient for this debit");
  }
  if (!wallet) wallet = await getOrCreateWallet(userId);

  const session = await mongoose.startSession();
  try {
    const result = await session.withTransaction(async () => {
      const existing = await WalletTransaction.findOne({ userId, idempotencyKey: input.idempotencyKey }).session(session).lean();
      if (existing) {
        assertSameAdjustment(existing, input);
        return { transaction: existing as WalletTransactionRecord, replayed: true };
      }

      const balanceDeltaPaise = input.type === "credit" ? input.amountPaise : -input.amountPaise;
      const balanceBounds = input.type === "credit"
        ? { $gte: Number.MIN_SAFE_INTEGER, $lte: Number.MAX_SAFE_INTEGER - input.amountPaise }
        : { $gte: input.amountPaise, $lte: Number.MAX_SAFE_INTEGER };
      const updatedWallet = await Wallet.findOneAndUpdate(
        { userId, balancePaise: balanceBounds },
        { $inc: { balancePaise: balanceDeltaPaise } },
        { returnDocument: "after", session, runValidators: true },
      ).lean();

      if (!updatedWallet) {
        if (input.type === "debit") {
          throw new AppError(409, API_ERROR_CODES.WALLET_INSUFFICIENT_BALANCE, "Wallet balance is insufficient for this debit");
        }
        throw new AppError(409, API_ERROR_CODES.WALLET_BALANCE_LIMIT_EXCEEDED, "Wallet balance would exceed the safe integer limit");
      }

      const [transaction] = await WalletTransaction.create([{
        userId,
        walletId: updatedWallet._id,
        type: `admin_${input.type}`,
        amountPaise: input.amountPaise,
        balanceDeltaPaise,
        balanceAfterPaise: updatedWallet.balancePaise,
        reason: input.reason,
        idempotencyKey: input.idempotencyKey,
      }], { session });

      return { transaction: transaction.toObject() as WalletTransactionRecord, replayed: false };
    });

    if (!result) throw new Error("Wallet transaction did not complete");
    return result;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      const existing = await WalletTransaction.findOne({ userId, idempotencyKey: input.idempotencyKey }).lean();
      if (existing) {
        assertSameAdjustment(existing, input);
        return { transaction: existing, replayed: true };
      }
    }
    throw error;
  } finally {
    await session.endSession();
  }
}
