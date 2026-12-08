import mongoose, { type InferSchemaType } from "mongoose";
import { USER_ROLES } from "@worli-dairy/shared";

export const userRoles = USER_ROLES;
const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  phone: { type: String, required: true, unique: true, trim: true },
  address: { type: String, trim: true },
  deliveryInstructions: { type: String, trim: true },
  role: { type: String, enum: userRoles, required: true },
  isActive: { type: Boolean, default: true },
  assignedRiderId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  assignedRouteId: { type: mongoose.Schema.Types.ObjectId, ref: "RiderRoute" },
  routeStopOrder: { type: Number, min: 1, validate: Number.isSafeInteger },
}, { timestamps: true });
userSchema.index(
  { assignedRouteId: 1, routeStopOrder: 1 },
  {
    name: "uniq_assigned_route_stop_position",
    unique: true,
    partialFilterExpression: { assignedRouteId: { $exists: true }, routeStopOrder: { $exists: true } },
  },
);
export type UserRecord = InferSchemaType<typeof userSchema>;
export const User = mongoose.models.User || mongoose.model("User", userSchema);
