import mongoose, { type InferSchemaType } from "mongoose";
import { RECHARGE_STATUSES } from "@worli-dairy/shared";

const rechargeSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  amountPaise: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
  currency: { type: String, enum: ["INR"], required: true, default: "INR", immutable: true },
  idempotencyKey: { type: String, required: true, trim: true, maxlength: 128, immutable: true },
  requestHash: { type: String, required: true, immutable: true },
  receipt: { type: String, required: true, immutable: true },
  status: { type: String, enum: [...RECHARGE_STATUSES], required: true, default: "order_creation_pending" },
  providerOrderId: { type: String },
  settledPaymentId: { type: String },
  principalWalletTransactionId: { type: mongoose.Schema.Types.ObjectId, ref: "WalletTransaction" },
  bonusWalletTransactionId: { type: mongoose.Schema.Types.ObjectId, ref: "WalletTransaction" },
  offerRedemptionId: { type: mongoose.Schema.Types.ObjectId, ref: "OfferRedemption" },
  settledAt: { type: Date },
  bonusAmountPaise: { type: Number, min: 0, validate: Number.isSafeInteger },
  orderCreationLeaseToken: { type: String, select: false },
  orderCreationLeaseUntil: { type: Date, select: false },
}, { timestamps: true, versionKey: false });

rechargeSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });
rechargeSchema.index({ receipt: 1 }, { unique: true });
rechargeSchema.index({ providerOrderId: 1 }, { unique: true, partialFilterExpression: { providerOrderId: { $type: "string" } } });
rechargeSchema.index({ settledPaymentId: 1 }, { unique: true, partialFilterExpression: { settledPaymentId: { $type: "string" } } });
rechargeSchema.index({ status: 1, createdAt: -1 });

export type RechargeRecord = InferSchemaType<typeof rechargeSchema>;
export const Recharge = mongoose.models.Recharge || mongoose.model("Recharge", rechargeSchema);
