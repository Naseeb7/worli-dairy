import mongoose, { type InferSchemaType } from "mongoose";
import { RECHARGE_RECONCILIATION_TYPES } from "@worli-dairy/shared";

const reconciliationActionSchema = new mongoose.Schema({
  actorId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  action: { type: String, enum: ["provider_event", "lookup", "order_linked", "abandoned", "resolved"], required: true },
  at: { type: Date, required: true },
  reason: { type: String, required: true, trim: true },
  evidence: { type: String, required: true, trim: true },
}, { _id: false, strict: "throw" });

const rechargeReconciliationSchema = new mongoose.Schema({
  caseKey: { type: String, required: true, immutable: true },
  rechargeId: { type: mongoose.Schema.Types.ObjectId, ref: "Recharge", required: true, immutable: true },
  type: { type: String, enum: [...RECHARGE_RECONCILIATION_TYPES], required: true, immutable: true },
  status: { type: String, enum: ["open", "resolved"], required: true, default: "open" },
  providerPaymentId: { type: String, immutable: true },
  providerOrderId: { type: String, immutable: true },
  originalRechargeId: { type: mongoose.Schema.Types.ObjectId, ref: "Recharge", immutable: true },
  actions: { type: [reconciliationActionSchema], default: [] },
  resolution: {
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    at: { type: Date },
    reason: { type: String, trim: true },
    evidence: { type: String, trim: true },
  },
}, { timestamps: true, versionKey: false, strict: "throw" });

rechargeReconciliationSchema.index({ caseKey: 1 }, { unique: true });
rechargeReconciliationSchema.index({ status: 1, createdAt: -1 });
rechargeReconciliationSchema.index({ rechargeId: 1, createdAt: -1 });

export type RechargeReconciliationRecord = InferSchemaType<typeof rechargeReconciliationSchema>;
export const RechargeReconciliation = mongoose.models.RechargeReconciliation
  || mongoose.model("RechargeReconciliation", rechargeReconciliationSchema);
