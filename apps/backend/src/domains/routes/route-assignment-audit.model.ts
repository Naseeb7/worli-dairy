import mongoose, { type InferSchemaType } from "mongoose";
import { MAX_AUDIT_REASON_LENGTH } from "../../utils/validation-limits";

const assignmentSnapshotSchema = new mongoose.Schema({
  riderId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  routeId: { type: mongoose.Schema.Types.ObjectId, ref: "RiderRoute" },
  stopOrder: { type: Number, min: 1, validate: Number.isSafeInteger },
}, { _id: false });

const routeAssignmentAuditSchema = new mongoose.Schema({
  kind: { type: String, enum: ["customer_assignment", "order_reassignment"], required: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: "Order" },
  previous: { type: assignmentSnapshotSchema, required: true },
  next: { type: assignmentSnapshotSchema, required: true },
  adminId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  reason: { type: String, required: true, trim: true, maxlength: MAX_AUDIT_REASON_LENGTH },
  occurredAt: { type: Date, required: true },
}, { timestamps: true, versionKey: false });

routeAssignmentAuditSchema.index({ customerId: 1, occurredAt: 1 });
routeAssignmentAuditSchema.index({ orderId: 1, occurredAt: 1 });
export type RouteAssignmentAuditRecord = InferSchemaType<typeof routeAssignmentAuditSchema>;
export const RouteAssignmentAudit = mongoose.models.RouteAssignmentAudit
  || mongoose.model("RouteAssignmentAudit", routeAssignmentAuditSchema);
