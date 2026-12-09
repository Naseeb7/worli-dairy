import mongoose, { type InferSchemaType } from "mongoose";
import { REWARD_TYPES } from "@worli-dairy/shared";

const rewardMilestoneSchema = new mongoose.Schema({
  deliveryCount: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  rewardType: { type: String, enum: [...REWARD_TYPES], required: true },
  valuePaise: { type: Number, min: 1, validate: Number.isSafeInteger },
  enabled: { type: Boolean, required: true, default: false },
}, { _id: false });

const rewardConfigurationSchema = new mongoose.Schema({
  _id: { type: String, enum: ["default"], default: "default", required: true },
  revision: { type: Number, required: true, default: 1, min: 1, validate: Number.isSafeInteger },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  milestones: {
    type: [rewardMilestoneSchema],
    required: true,
    default: [],
    validate: {
      validator(milestones: Array<{ deliveryCount: number; valuePaise?: number; enabled: boolean }>) {
        const counts = milestones.map(({ deliveryCount }) => deliveryCount);
        return new Set(counts).size === counts.length
          && milestones.every(({ enabled, valuePaise }) => !enabled || (valuePaise !== undefined && Number.isSafeInteger(valuePaise) && valuePaise > 0));
      },
      message: "Milestone counts must be unique and enabled rewards require a positive safe-integer value",
    },
  },
}, { timestamps: true, versionKey: false });

export type RewardConfigurationRecord = InferSchemaType<typeof rewardConfigurationSchema>;
export const RewardConfiguration = mongoose.models.RewardConfiguration
  || mongoose.model("RewardConfiguration", rewardConfigurationSchema);
