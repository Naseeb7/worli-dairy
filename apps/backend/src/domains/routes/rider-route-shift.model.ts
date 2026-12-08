import mongoose, { type InferSchemaType } from "mongoose";

const riderRouteShiftSchema = new mongoose.Schema({
  routeId: { type: mongoose.Schema.Types.ObjectId, ref: "RiderRoute", required: true },
  deliveryDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  startedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  startedAt: { type: Date, required: true },
}, { timestamps: true, versionKey: false });

riderRouteShiftSchema.index({ routeId: 1, deliveryDate: 1 }, { unique: true });
export type RiderRouteShiftRecord = InferSchemaType<typeof riderRouteShiftSchema>;
export const RiderRouteShift = mongoose.models.RiderRouteShift
  || mongoose.model("RiderRouteShift", riderRouteShiftSchema);
