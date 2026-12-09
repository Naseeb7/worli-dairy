import { z } from "zod";
import { AppError } from "../../middleware/error-handler";
import { Product } from "./product.model";
import { API_ERROR_CODES } from "@worli-dairy/shared";

export const productInput = z.object({
  name: z.string().trim().min(1),
  description: z.string().trim().default(""),
  pricePaise: z.number().int().positive().safe(),
  quantity: z.number().int().positive(),
  unit: z.string().trim().min(1),
  isActive: z.boolean().default(true),
});
export const productPatch = productInput.partial();

export async function listProducts() { return Product.find({ isActive: true }).sort({ name: 1 }).lean(); }
export async function listAdminProducts() { return Product.find({}).sort({ name: 1 }).lean(); }
export async function findProduct(id: string) {
  const product = await Product.findOne({ _id: id, isActive: true }).lean();
  if (!product) throw new AppError(404, API_ERROR_CODES.PRODUCT_NOT_FOUND, "Product not found");
  return product;
}
export async function createProduct(input: z.infer<typeof productInput>) {
  try { return await Product.create(input); }
  catch (error) { if ((error as { code?: number }).code === 11000) throw new AppError(409, API_ERROR_CODES.PRODUCT_EXISTS, "A product with this name already exists"); throw error; }
}
export async function updateProduct(id: string, input: z.infer<typeof productPatch>) {
  try {
    const product = await Product.findByIdAndUpdate(id, { $set: input }, { new: true, runValidators: true });
    if (!product) throw new AppError(404, API_ERROR_CODES.PRODUCT_NOT_FOUND, "Product not found");
    return product;
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      throw new AppError(409, API_ERROR_CODES.PRODUCT_EXISTS, "A product with this name already exists");
    }
    throw error;
  }
}
