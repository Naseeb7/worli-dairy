import mongoose, { type InferSchemaType } from "mongoose";
import { REWARD_TYPES } from "@worli-dairy/shared";

function isBusinessDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const rewardAwardSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  milestoneDays: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
  sourceOrderId: { type: mongoose.Schema.Types.ObjectId, ref: "Order", required: true, immutable: true },
  deliveryDate: { type: String, required: true, validate: { validator: isBusinessDate, message: "Date must be a valid YYYY-MM-DD business date" }, immutable: true },
  configurationRevision: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
  rewardType: { type: String, enum: [...REWARD_TYPES], required: true, immutable: true },
  rewardValuePaise: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
  walletTransactionId: { type: mongoose.Schema.Types.ObjectId, ref: "WalletTransaction", required: true, immutable: true },
}, { timestamps: true, versionKey: false, strict: "throw" });

rewardAwardSchema.index({ userId: 1, milestoneDays: 1 }, { unique: true });
rewardAwardSchema.index({ userId: 1, createdAt: -1 });

export type RewardAwardRecord = InferSchemaType<typeof rewardAwardSchema>;
export const RewardAward = mongoose.models.RewardAward || mongoose.model("RewardAward", rewardAwardSchema);
