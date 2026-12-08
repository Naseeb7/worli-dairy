import mongoose, { type InferSchemaType } from "mongoose";

const offerCustomerUsageSchema = new mongoose.Schema({
  offerId: { type: mongoose.Schema.Types.ObjectId, ref: "Offer", required: true, immutable: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  usageCount: { type: Number, required: true, default: 0, min: 0, validate: Number.isSafeInteger },
}, { timestamps: true, versionKey: false });

offerCustomerUsageSchema.index({ offerId: 1, userId: 1 }, { unique: true });

export type OfferCustomerUsageRecord = InferSchemaType<typeof offerCustomerUsageSchema>;
export const OfferCustomerUsage = mongoose.models.OfferCustomerUsage
  || mongoose.model("OfferCustomerUsage", offerCustomerUsageSchema);
