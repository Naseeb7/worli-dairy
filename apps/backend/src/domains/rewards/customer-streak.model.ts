import mongoose, { type InferSchemaType } from "mongoose";

function isBusinessDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const customerStreakSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  currentStreak: { type: Number, required: true, default: 0, min: 0, validate: Number.isSafeInteger },
  lastSuccessfulDeliveryDate: { type: String, validate: { validator: isBusinessDate, message: "Date must be a valid YYYY-MM-DD business date" } },
  lastProcessedScheduledDeliveryDate: { type: String, validate: { validator: isBusinessDate, message: "Date must be a valid YYYY-MM-DD business date" } },
}, { timestamps: true, versionKey: false });

customerStreakSchema.index({ userId: 1 }, { unique: true });

export type CustomerStreakRecord = InferSchemaType<typeof customerStreakSchema>;
export const CustomerStreak = mongoose.models.CustomerStreak
  || mongoose.model("CustomerStreak", customerStreakSchema);
