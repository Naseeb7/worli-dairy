import mongoose, { type InferSchemaType } from "mongoose";

export const userRoles = ["consumer", "rider", "admin"] as const;
const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  phone: { type: String, required: true, unique: true, trim: true },
  role: { type: String, enum: userRoles, required: true },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });
userSchema.index({ phone: 1 }, { unique: true });
export type UserRecord = InferSchemaType<typeof userSchema>;
export const User = mongoose.models.User || mongoose.model("User", userSchema);
