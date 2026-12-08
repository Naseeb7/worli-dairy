import mongoose, { type InferSchemaType } from "mongoose";
import { RECHARGE_PAYMENT_STATUSES } from "@worli-dairy/shared";

const rechargePaymentSchema = new mongoose.Schema({
  provider: { type: String, enum: ["razorpay"], required: true, immutable: true },
  providerPaymentId: { type: String, required: true, immutable: true },
  rechargeId: { type: mongoose.Schema.Types.ObjectId, ref: "Recharge", required: true, immutable: true },
  providerOrderId: { type: String, required: true, immutable: true },
  amountPaise: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
  currency: { type: String, required: true, immutable: true },
  status: { type: String, enum: [...RECHARGE_PAYMENT_STATUSES], required: true },
  capturedAt: { type: Date },
  lastEventAt: { type: Date, required: true },
}, { timestamps: true, versionKey: false });

rechargePaymentSchema.index({ provider: 1, providerPaymentId: 1 }, { unique: true });
rechargePaymentSchema.index({ rechargeId: 1, createdAt: 1 });

export type RechargePaymentRecord = InferSchemaType<typeof rechargePaymentSchema>;
export const RechargePayment = mongoose.models.RechargePayment
  || mongoose.model("RechargePayment", rechargePaymentSchema);
