import mongoose, { type InferSchemaType } from "mongoose";
import {
  DELIVERY_ACTION_STATUSES,
  DELIVERY_NOT_DELIVERED_REASONS,
  DELIVERY_OUTCOMES,
} from "@worli-dairy/shared";
import { MAX_AUDIT_REASON_LENGTH } from "../../utils/validation-limits";

const deliveryGpsSchema = new mongoose.Schema({
  latitude: { type: Number, required: true, min: -90, max: 90 },
  longitude: { type: Number, required: true, min: -180, max: 180 },
  accuracyMeters: { type: Number, min: 0 },
}, { _id: false });

const deliveryActionSchema = new mongoose.Schema({
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: "Order", required: true },
  riderId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  source: { type: String, enum: ["rider", "system"], required: true },
  outcome: { type: String, enum: [...DELIVERY_OUTCOMES], required: true },
  reason: { type: String, enum: [...DELIVERY_NOT_DELIVERED_REASONS] },
  status: { type: String, enum: [...DELIVERY_ACTION_STATUSES], required: true },
  idempotencyKey: { type: String, required: true, trim: true, maxlength: 128 },
  deviceTimestamp: { type: Date },
  serverReceivedAt: { type: Date, required: true },
  effectiveAt: { type: Date },
  processedAt: { type: Date },
  gps: { type: deliveryGpsSchema },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  reviewedAt: { type: Date },
  reviewDecision: { type: String, enum: ["approved", "rejected"] },
  reviewReason: { type: String, trim: true, maxlength: MAX_AUDIT_REASON_LENGTH },
}, { timestamps: true, versionKey: false });

deliveryActionSchema.index({ orderId: 1, idempotencyKey: 1 }, { unique: true });
deliveryActionSchema.index({ status: 1, serverReceivedAt: 1 });
deliveryActionSchema.index({ orderId: 1, createdAt: 1 });

export type DeliveryActionRecord = InferSchemaType<typeof deliveryActionSchema>;
export const DeliveryAction = mongoose.models.DeliveryAction || mongoose.model("DeliveryAction", deliveryActionSchema);
