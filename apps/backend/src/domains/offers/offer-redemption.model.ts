import mongoose, { type InferSchemaType } from "mongoose";
import { OFFER_TYPES, OFFER_VALUE_TYPES } from "@worli-dairy/shared";

const redemptionSnapshotSchema = new mongoose.Schema({
  name: { type: String, required: true, immutable: true },
  type: { type: String, enum: [...OFFER_TYPES], required: true, immutable: true },
  valueType: { type: String, enum: [...OFFER_VALUE_TYPES], required: true, immutable: true },
  value: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
  eligibilityAudience: { type: String, enum: ["all_customers", "new_subscriber"], required: true, immutable: true },
  startsAt: { type: Date, required: true, immutable: true },
  endsAt: { type: Date, required: true, immutable: true },
  perCustomerUsageLimit: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
  transactionAmountPaise: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
  appliedAmountPaise: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
}, { _id: false, strict: "throw" });

const offerRedemptionSchema = new mongoose.Schema({
  offerId: { type: mongoose.Schema.Types.ObjectId, ref: "Offer", required: true, immutable: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  transactionType: { type: String, enum: ["order", "recharge"], required: true, immutable: true },
  transactionId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
  eligibilityKey: { type: String, enum: ["new_subscriber"], immutable: true },
  snapshot: { type: redemptionSnapshotSchema, required: true, immutable: true },
}, { timestamps: true, versionKey: false, strict: "throw" });

offerRedemptionSchema.pre("validate", function () {
  const requiresNewSubscriberKey = this.snapshot?.eligibilityAudience === "new_subscriber";
  if (requiresNewSubscriberKey && this.eligibilityKey !== "new_subscriber") {
    this.invalidate("eligibilityKey", "New-subscriber redemptions require the new_subscriber eligibility key");
  } else if (!requiresNewSubscriberKey && this.eligibilityKey !== undefined) {
    this.invalidate("eligibilityKey", "Ordinary redemptions must not have an eligibility key");
  }
});

offerRedemptionSchema.index({ transactionType: 1, transactionId: 1 }, { unique: true });
offerRedemptionSchema.index(
  { userId: 1, eligibilityKey: 1 },
  { unique: true, partialFilterExpression: { eligibilityKey: "new_subscriber" } },
);
offerRedemptionSchema.index({ offerId: 1, userId: 1, createdAt: -1 });

export type OfferRedemptionRecord = InferSchemaType<typeof offerRedemptionSchema>;
export const OfferRedemption = mongoose.models.OfferRedemption
  || mongoose.model("OfferRedemption", offerRedemptionSchema);
