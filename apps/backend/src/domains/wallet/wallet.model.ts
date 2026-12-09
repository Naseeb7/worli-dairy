import mongoose, { type InferSchemaType } from "mongoose";
import { WALLET_TRANSACTION_TYPES } from "@worli-dairy/shared";
import { MAX_AUDIT_REASON_LENGTH } from "../../utils/validation-limits";

const walletSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
  balancePaise: { type: Number, required: true, default: 0, validate: Number.isSafeInteger },
}, { timestamps: true });

export const walletTransactionTypes = WALLET_TRANSACTION_TYPES;

const walletTransactionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  walletId: { type: mongoose.Schema.Types.ObjectId, ref: "Wallet", required: true },
  rechargeId: { type: mongoose.Schema.Types.ObjectId, ref: "Recharge", immutable: true },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: "Order", immutable: true },
  offerRedemptionId: { type: mongoose.Schema.Types.ObjectId, ref: "OfferRedemption", immutable: true },
  subtotalAmountPaise: { type: Number, min: 0, validate: Number.isSafeInteger, immutable: true },
  discountAmountPaise: { type: Number, min: 0, validate: Number.isSafeInteger, immutable: true },
  type: { type: String, enum: walletTransactionTypes, required: true },
  amountPaise: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  balanceDeltaPaise: { type: Number, required: true, validate: Number.isSafeInteger },
  balanceAfterPaise: { type: Number, required: true, validate: Number.isSafeInteger },
  reason: { type: String, required: true, trim: true, maxlength: MAX_AUDIT_REASON_LENGTH },
  idempotencyKey: { type: String, required: true, trim: true },
}, { timestamps: true, versionKey: false });

walletTransactionSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });
walletTransactionSchema.index({ userId: 1, createdAt: -1, _id: -1 });
walletTransactionSchema.index(
  { rechargeId: 1, type: 1 },
  { unique: true, partialFilterExpression: { rechargeId: { $type: "objectId" } } },
);

export type WalletRecord = InferSchemaType<typeof walletSchema>;
export type WalletTransactionRecord = InferSchemaType<typeof walletTransactionSchema>;

export const Wallet = mongoose.models.Wallet || mongoose.model("Wallet", walletSchema);
export const WalletTransaction = mongoose.models.WalletTransaction || mongoose.model("WalletTransaction", walletTransactionSchema);
