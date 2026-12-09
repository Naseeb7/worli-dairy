import mongoose, { type InferSchemaType } from "mongoose";

const addOnSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
  quantity: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  deliveryDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  idempotencyKey: { type: String, required: true, trim: true, maxlength: 128 },
  status: { type: String, enum: ["pending", "included", "product_unavailable", "wallet_ineligible"], default: "pending", required: true },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: "Order" },
}, { timestamps: true, versionKey: false });

addOnSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });
addOnSchema.index({ deliveryDate: 1, status: 1, userId: 1 });

export type AddOnRecord = InferSchemaType<typeof addOnSchema>;
export const AddOn = mongoose.models.AddOn || mongoose.model("AddOn", addOnSchema);
