import mongoose, { type InferSchemaType } from "mongoose";

const businessDatePattern = /^\d{4}-\d{2}-\d{2}$/;
const customerStreakSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  currentStreak: { type: Number, required: true, default: 0, min: 0, validate: Number.isSafeInteger },
  lastSuccessfulDeliveryDate: { type: String, match: businessDatePattern },
  lastProcessedScheduledDeliveryDate: { type: String, match: businessDatePattern },
}, { timestamps: true, versionKey: false });

customerStreakSchema.index({ userId: 1 }, { unique: true });

export type CustomerStreakRecord = InferSchemaType<typeof customerStreakSchema>;
export const CustomerStreak = mongoose.models.CustomerStreak
  || mongoose.model("CustomerStreak", customerStreakSchema);
