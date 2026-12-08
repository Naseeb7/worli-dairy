import mongoose, { type InferSchemaType } from "mongoose";
import {
  OFFER_ELIGIBILITY_AUDIENCES,
  OFFER_STATUSES,
  OFFER_TYPES,
  OFFER_VALUE_TYPES,
} from "@worli-dairy/shared";

const offerSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 1 },
  description: { type: String, trim: true },
  type: { type: String, enum: [...OFFER_TYPES], required: true },
  status: { type: String, enum: [...OFFER_STATUSES], required: true, default: "draft" },
  valueType: { type: String, enum: [...OFFER_VALUE_TYPES], required: true },
  value: {
    type: Number,
    required: true,
    min: 1,
    validate: {
      validator(this: { valueType?: string }, value: number) {
        return Number.isSafeInteger(value) && (this.valueType !== "percentage" || value <= 100);
      },
      message: "Offer value must be a safe integer and a percentage cannot exceed 100",
    },
  },
  eligibilityAudience: { type: String, enum: [...OFFER_ELIGIBILITY_AUDIENCES], required: true, default: "all_customers" },
  startsAt: { type: Date, required: true },
  endsAt: {
    type: Date,
    required: true,
    validate: {
      validator(this: { startsAt?: Date }, value: Date) {
        return !this.startsAt || value.getTime() > this.startsAt.getTime();
      },
      message: "Offer end must be after its start",
    },
  },
  perCustomerUsageLimit: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  redemptionSequence: { type: Number, required: true, default: 0, min: 0, validate: Number.isSafeInteger, select: false },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
}, { timestamps: true, versionKey: false });

offerSchema.index({ status: 1, startsAt: 1, endsAt: 1 });

export type OfferRecord = InferSchemaType<typeof offerSchema>;
export const Offer = mongoose.models.Offer || mongoose.model("Offer", offerSchema);
