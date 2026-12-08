import mongoose, { type InferSchemaType } from "mongoose";

const riderRouteSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 100, unique: true },
  riderId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  isActive: { type: Boolean, default: true, required: true },
  assignmentVersion: { type: Number, default: 0, required: true, min: 0, validate: Number.isSafeInteger },
}, { timestamps: true });

riderRouteSchema.index({ riderId: 1, isActive: 1 });
export type RiderRouteRecord = InferSchemaType<typeof riderRouteSchema>;
export const RiderRoute = mongoose.models.RiderRoute || mongoose.model("RiderRoute", riderRouteSchema);
