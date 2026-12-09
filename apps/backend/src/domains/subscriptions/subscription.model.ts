import mongoose, { type InferSchemaType } from "mongoose";

export const subscriptionFrequencies = ["daily", "alternate_days", "weekdays"] as const;
const pauseRangeSchema = new mongoose.Schema({
  startDate: { type: String, required: true },
  endDate: { type: String, required: true },
}, { _id: false });
const pendingChangeSchema = new mongoose.Schema({
  effectiveDate: { type: String, required: true },
  changes: {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
    quantity: { type: Number, min: 1 },
    frequency: { type: String, enum: subscriptionFrequencies },
    weekdays: { type: [{ type: Number, min: 1, max: 7 }], default: undefined },
    status: { type: String, enum: ["cancelled"] },
  },
}, { _id: false });
const subscriptionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
  quantity: { type: Number, required: true, min: 1 },
  frequency: { type: String, enum: subscriptionFrequencies, required: true },
  weekdays: { type: [Number], default: undefined, validate: { validator: (value: number[] | undefined) => value === undefined || value.every((day) => Number.isInteger(day) && day >= 1 && day <= 7), message: "Weekdays must be between 1 (Monday) and 7 (Sunday)" } },
  startDate: { type: String, required: true },
  status: { type: String, enum: ["active", "cancelled", "product_unavailable"], default: "active" },
  pauseRanges: { type: [pauseRangeSchema], default: [] },
  skippedDates: { type: [String], default: [] },
  pendingChanges: { type: [pendingChangeSchema], default: [] },
}, { timestamps: true });
subscriptionSchema.index({ userId: 1, status: 1 });
subscriptionSchema.index({ userId: 1, productId: 1 }, { unique: true, partialFilterExpression: { status: "active" } });
export type SubscriptionRecord = InferSchemaType<typeof subscriptionSchema>;
export const Subscription = mongoose.models.Subscription || mongoose.model("Subscription", subscriptionSchema);
