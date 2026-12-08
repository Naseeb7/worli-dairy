import mongoose, { type InferSchemaType } from "mongoose";
import { DELIVERY_NOT_DELIVERED_REASONS, DELIVERY_STATUSES, ORDER_STATUSES } from "@worli-dairy/shared";
import { MAX_AUDIT_REASON_LENGTH } from "../../utils/validation-limits";

export const orderLineSchema = new mongoose.Schema({
  subscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: "Subscription", required: true },
  productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
  productName: { type: String, required: true },
  productQuantity: { type: Number, required: true, min: 1 },
  productUnit: { type: String, required: true },
  subscriptionQuantity: { type: Number, required: true, min: 1 },
  unitPricePaise: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  lineTotalPaise: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
}, { _id: false });
export type OrderLineSnapshot = InferSchemaType<typeof orderLineSchema>;

const orderSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  deliveryDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  generationRunId: { type: mongoose.Schema.Types.ObjectId, ref: "OrderGenerationRun", required: true },
  items: { type: [orderLineSchema], required: true, validate: (items: unknown[]) => items.length > 0 },
  totalAmountPaise: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  status: { type: String, enum: [...ORDER_STATUSES], default: "scheduled", required: true },
  assignedRiderId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  assignedRouteId: { type: mongoose.Schema.Types.ObjectId, ref: "RiderRoute" },
  routeName: { type: String, trim: true },
  routeStopOrder: { type: Number, min: 1, validate: Number.isSafeInteger },
  deliveryStatus: { type: String, enum: [...DELIVERY_STATUSES], default: "open", required: true },
  notDeliveredReason: { type: String, enum: [...DELIVERY_NOT_DELIVERED_REASONS] },
  deliveredAt: { type: Date },
  pendingDeliveryActionId: { type: mongoose.Schema.Types.ObjectId, ref: "DeliveryAction" },
  cancelledAt: { type: Date },
  cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  cancellationReason: { type: String, trim: true, maxlength: MAX_AUDIT_REASON_LENGTH },
}, { timestamps: true });

orderSchema.index({ userId: 1, deliveryDate: 1 }, { unique: true });
orderSchema.index({ deliveryDate: 1, status: 1 });
orderSchema.index({ deliveryDate: 1, assignedRiderId: 1, deliveryStatus: 1 });
orderSchema.index({ deliveryDate: 1, assignedRiderId: 1, status: 1, routeName: 1, routeStopOrder: 1 });
orderSchema.index({ assignedRouteId: 1, deliveryDate: 1, status: 1, deliveryStatus: 1 });
orderSchema.index(
  { assignedRouteId: 1, deliveryDate: 1, routeStopOrder: 1 },
  {
    name: "uniq_route_delivery_stop_position",
    unique: true,
    partialFilterExpression: { assignedRouteId: { $exists: true }, routeStopOrder: { $exists: true }, status: "scheduled" },
  },
);
orderSchema.index({ generationRunId: 1 });

export type OrderRecord = InferSchemaType<typeof orderSchema>;
export const Order = mongoose.models.Order || mongoose.model("Order", orderSchema);
