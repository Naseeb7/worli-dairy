import mongoose, { type InferSchemaType } from "mongoose";
import { REWARD_TYPES } from "@worli-dairy/shared";

const rewardAwardSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  milestoneDays: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
  sourceOrderId: { type: mongoose.Schema.Types.ObjectId, ref: "Order", required: true, immutable: true },
  deliveryDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/, immutable: true },
  configurationRevision: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
  rewardType: { type: String, enum: [...REWARD_TYPES], required: true, immutable: true },
  rewardValuePaise: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
  walletTransactionId: { type: mongoose.Schema.Types.ObjectId, ref: "WalletTransaction", required: true, immutable: true },
}, { timestamps: true, versionKey: false, strict: "throw" });

rewardAwardSchema.index({ userId: 1, milestoneDays: 1 }, { unique: true });
rewardAwardSchema.index({ userId: 1, createdAt: -1 });

export type RewardAwardRecord = InferSchemaType<typeof rewardAwardSchema>;
export const RewardAward = mongoose.models.RewardAward || mongoose.model("RewardAward", rewardAwardSchema);
