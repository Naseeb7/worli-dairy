import mongoose, { type InferSchemaType } from "mongoose";
import {
  ORDER_GENERATION_ITEM_OUTCOMES,
  ORDER_GENERATION_ITEM_STATUSES,
  ORDER_GENERATION_RUN_STATUSES,
  ORDER_GENERATION_SKIP_REASONS,
} from "@worli-dairy/shared";
import { orderLineSchema } from "./order.model";

const generationRunSchema = new mongoose.Schema({
  businessDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  cutoffAt: { type: Date, required: true },
  settingsRevision: { type: Number, min: 0, validate: Number.isSafeInteger },
  settingsSnapshot: {
    subscriptionCutoff: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    riderLockout: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    timezone: { type: String },
  },
  status: { type: String, enum: [...ORDER_GENERATION_RUN_STATUSES], required: true, default: "running" },
  attemptCount: { type: Number, required: true, default: 0, min: 0, validate: Number.isSafeInteger },
  attemptsInCycle: { type: Number, required: true, default: 0, min: 0, validate: Number.isSafeInteger },
  retryCycle: { type: Number, required: true, default: 0, min: 0, validate: Number.isSafeInteger },
  lastAttemptAt: { type: Date },
  completedAt: { type: Date },
  failureSummary: { type: String },
  leaseToken: { type: String },
  leaseUntil: { type: Date },
}, { timestamps: true });

generationRunSchema.index({ businessDate: 1 }, { unique: true });
generationRunSchema.index({ status: 1, leaseUntil: 1 });

const subscriptionResultSchema = new mongoose.Schema({
  subscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: "Subscription", required: true },
  productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
  outcome: { type: String, enum: [...ORDER_GENERATION_ITEM_OUTCOMES], required: true },
  reason: { type: String, enum: [...ORDER_GENERATION_SKIP_REASONS] },
  productSnapshot: { type: orderLineSchema },
}, { _id: false });

const addOnResultSchema = new mongoose.Schema({
  addOnId: { type: mongoose.Schema.Types.ObjectId, ref: "AddOn", required: true },
  productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
  outcome: { type: String, enum: ["included", "skipped"], required: true },
  reason: { type: String, enum: ["product_unavailable", "wallet_ineligible"] },
  productSnapshot: { type: orderLineSchema },
}, { _id: false });

const generationItemSchema = new mongoose.Schema({
  runId: { type: mongoose.Schema.Types.ObjectId, ref: "OrderGenerationRun", required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  status: { type: String, enum: [...ORDER_GENERATION_ITEM_STATUSES], required: true, default: "pending" },
  snapshotReady: { type: Boolean, required: true, default: false },
  walletBalancePaiseAtCutoff: { type: Number, validate: Number.isSafeInteger },
  walletEligibleAtCutoff: { type: Boolean },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: "Order" },
  subscriptionResults: { type: [subscriptionResultSchema], default: [] },
  addOnResults: { type: [addOnResultSchema], default: [] },
  failureSummary: { type: String },
  completedAt: { type: Date },
}, { timestamps: true });

generationItemSchema.index({ runId: 1, userId: 1 }, { unique: true });
generationItemSchema.index({ runId: 1, status: 1 });
generationItemSchema.index({ userId: 1, status: 1, runId: 1 });

export type OrderGenerationRunRecord = InferSchemaType<typeof generationRunSchema>;
export type OrderGenerationItemRecord = InferSchemaType<typeof generationItemSchema>;

export const OrderGenerationRun = mongoose.models.OrderGenerationRun
  || mongoose.model("OrderGenerationRun", generationRunSchema);
export const OrderGenerationItem = mongoose.models.OrderGenerationItem
  || mongoose.model("OrderGenerationItem", generationItemSchema);
