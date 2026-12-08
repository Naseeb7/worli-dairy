import mongoose from "mongoose";
import { API_ERROR_CODES } from "@worli-dairy/shared";
import { AppError } from "../../middleware/error-handler";
import { User } from "./user.model";

export async function assignRiderToConsumer(userId: string, riderId: string | null) {
  if (!mongoose.isValidObjectId(userId)) {
    throw new AppError(404, API_ERROR_CODES.NOT_FOUND, "Consumer not found");
  }
  if (riderId !== null) {
    if (!mongoose.isValidObjectId(riderId)) {
      throw new AppError(404, API_ERROR_CODES.RIDER_NOT_FOUND, "Rider not found");
    }
    const rider = await User.findOne({ _id: riderId, role: "rider", isActive: true }).select("_id").lean();
    if (!rider) throw new AppError(404, API_ERROR_CODES.RIDER_NOT_FOUND, "Active rider not found");
  }

  const update = riderId === null ? { $unset: { assignedRiderId: 1 } } : { $set: { assignedRiderId: riderId } };
  const consumer = await User.findOneAndUpdate(
    { _id: userId, role: "consumer" },
    update,
    { returnDocument: "after", runValidators: true },
  ).select("_id name role assignedRiderId").lean();
  if (!consumer) throw new AppError(404, API_ERROR_CODES.NOT_FOUND, "Consumer not found");
  return {
    id: String(consumer._id),
    name: consumer.name,
    role: consumer.role,
    ...(consumer.assignedRiderId ? { assignedRiderId: String(consumer.assignedRiderId) } : {}),
  };
}
