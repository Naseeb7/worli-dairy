import mongoose, { type InferSchemaType } from "mongoose";

const paymentWebhookEventSchema = new mongoose.Schema({
  provider: { type: String, enum: ["razorpay"], required: true, immutable: true },
  eventId: { type: String, required: true, immutable: true },
  eventType: { type: String, required: true, immutable: true },
  providerPaymentId: { type: String },
  providerOrderId: { type: String },
  outcome: { type: String, enum: ["processed", "ignored", "reconciliation_required"], required: true, immutable: true },
  receivedAt: { type: Date, required: true, immutable: true },
  processedAt: { type: Date, required: true, immutable: true },
}, { timestamps: true, versionKey: false });

paymentWebhookEventSchema.index({ provider: 1, eventId: 1 }, { unique: true });

export type PaymentWebhookEventRecord = InferSchemaType<typeof paymentWebhookEventSchema>;
export const PaymentWebhookEvent = mongoose.models.PaymentWebhookEvent
  || mongoose.model("PaymentWebhookEvent", paymentWebhookEventSchema);
