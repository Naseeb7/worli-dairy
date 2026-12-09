import mongoose from "mongoose";
import { API_ERROR_CODES, type ConsumerDeliveryInstructionsContract } from "@worli-dairy/shared";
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
export async function updateConsumerDeliveryInstructions(
  userId: string,
  deliveryInstructions: string | null,
): Promise<ConsumerDeliveryInstructionsContract> {
  const update = deliveryInstructions === null
    ? { $unset: { deliveryInstructions: 1 } }
    : { $set: { deliveryInstructions: deliveryInstructions.trim() } };
  const user = await User.findOneAndUpdate(
    { _id: userId, role: "consumer", isActive: true },
    update,
    { returnDocument: "after", runValidators: true },
  ).select("address deliveryInstructions").lean();
  if (!user) throw new AppError(404, API_ERROR_CODES.NOT_FOUND, "Consumer not found");
  return {
    ...(user.address ? { address: user.address } : {}),
    ...(user.deliveryInstructions ? { deliveryInstructions: user.deliveryInstructions } : {}),
  };
}

export async function getConsumerDeliveryInstructions(userId: string): Promise<ConsumerDeliveryInstructionsContract> {
  const user = await User.findOne({ _id: userId, role: "consumer", isActive: true })
    .select("address deliveryInstructions")
    .lean();
  if (!user) throw new AppError(404, API_ERROR_CODES.NOT_FOUND, "Consumer not found");
  const deliveryInstructions = user.deliveryInstructions?.trim();
  return {
    ...(user.address ? { address: user.address } : {}),
    ...(deliveryInstructions ? { deliveryInstructions } : {}),
  };
}
