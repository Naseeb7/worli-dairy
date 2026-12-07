import mongoose, { type InferSchemaType } from "mongoose";

const productSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  description: { type: String, default: "", trim: true },
  pricePaise: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  quantity: { type: Number, required: true, min: 1 },
  unit: { type: String, required: true, trim: true },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });
productSchema.index({ name: 1 }, { unique: true });
export type ProductRecord = InferSchemaType<typeof productSchema>;
export const Product = mongoose.models.Product || mongoose.model("Product", productSchema);
