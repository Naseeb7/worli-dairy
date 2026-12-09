import mongoose from "mongoose";
import { API_ERROR_CODES, type ConsumerAddOnContract } from "@worli-dairy/shared";
import { AppError } from "../../middleware/error-handler";
import { addBusinessDays } from "../../utils/business-time";
import { getActiveBusinessSettings } from "../settings/business-calendar.service";
import { Settings } from "../settings/settings.model";
import { Product } from "../products/product.model";
import { User } from "../users/user.model";
import { Order } from "./order.model";
import { OrderGenerationRun } from "./order-generation.model";
import { AddOn } from "./add-on.model";

export type CreateAddOnInput = { productId: string; quantity: number; idempotencyKey: string };

function sameRequest(record: any, input: CreateAddOnInput): boolean {
  return String(record.productId) === input.productId && record.quantity === input.quantity;
}

function toContract(record: any, productName: string, replayed = false): ConsumerAddOnContract {
  return {
    id: String(record._id),
    productId: String(record.productId),
    productName,
    quantity: record.quantity,
    deliveryDate: record.deliveryDate,
    status: record.status,
    ...(record.orderId ? { orderId: String(record.orderId) } : {}),
    ...(replayed ? { replayed: true } : {}),
  };
}

export async function createConsumerAddOn(userId: string, input: CreateAddOnInput, now = new Date()): Promise<ConsumerAddOnContract> {
  if (!mongoose.isValidObjectId(userId) || !mongoose.isValidObjectId(input.productId)) {
    throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Consumer or product ID is invalid");
  }
  if (!Number.isSafeInteger(input.quantity) || input.quantity < 1) {
    throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Add-on quantity must be a positive safe integer");
  }
  const prior = await AddOn.findOne({ userId, idempotencyKey: input.idempotencyKey }).lean();
  if (prior) {
    if (!sameRequest(prior, input)) throw new AppError(409, API_ERROR_CODES.IDEMPOTENCY_KEY_CONFLICT, "Idempotency key was already used for a different add-on");
    const priorProduct = await Product.findById(prior.productId).select("name").lean();
    return toContract(prior, priorProduct?.name ?? "", true);
  }

  const user = await User.findOne({ _id: userId, role: "consumer", isActive: true }).select("_id").lean();
  if (!user) throw new AppError(404, API_ERROR_CODES.NOT_FOUND, "Consumer not found");
  await getActiveBusinessSettings(now);
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(async () => {
      const repeated = await AddOn.findOne({ userId, idempotencyKey: input.idempotencyKey }).session(session).lean();
      if (repeated) {
        if (!sameRequest(repeated, input)) throw new AppError(409, API_ERROR_CODES.IDEMPOTENCY_KEY_CONFLICT, "Idempotency key was already used for a different add-on");
        const repeatedProduct = await Product.findById(repeated.productId).select("name").session(session).lean();
        return toContract(repeated, repeatedProduct?.name ?? "", true);
      }
      // This write shares the settings document with logical cutoff advancement.
      // A request racing the cutoff therefore retries against the new business date.
      const calendar = await Settings.findOneAndUpdate(
        { _id: "app" },
        { $inc: { orderAdmissionSequence: 1 } },
        { returnDocument: "after", session },
      ).lean();
      if (!calendar?.lastBusinessDate) throw new Error("Business calendar is unavailable for add-on scheduling");
      const deliveryDate = addBusinessDays(calendar.lastBusinessDate, 1);
      const product = await Product.findOne({ _id: input.productId, isActive: true }).session(session).lean();
      if (!product) throw new AppError(422, API_ERROR_CODES.PRODUCT_UNAVAILABLE, "Selected product is missing or inactive");
      const lineTotal = product.pricePaise * input.quantity;
      if (!Number.isSafeInteger(lineTotal) || lineTotal <= 0) {
        throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Add-on total is outside the supported safe integer range");
      }
      if (await OrderGenerationRun.exists({ businessDate: deliveryDate }).session(session)
        || await Order.exists({ userId, deliveryDate }).session(session)) {
        throw new AppError(409, API_ERROR_CODES.ORDER_GENERATION_NOT_DUE, "The delivery order has already entered generation");
      }
      const [record] = await AddOn.create([{
        userId,
        productId: product._id,
        quantity: input.quantity,
        deliveryDate,
        idempotencyKey: input.idempotencyKey,
        status: "pending",
      }], { session });
      return toContract(record.toObject(), product.name);
    });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
      const repeated = await AddOn.findOne({ userId, idempotencyKey: input.idempotencyKey }).lean();
      if (repeated) {
        if (!sameRequest(repeated, input)) throw new AppError(409, API_ERROR_CODES.IDEMPOTENCY_KEY_CONFLICT, "Idempotency key was already used for a different add-on");
        const product = await Product.findById(repeated.productId).select("name").lean();
        return toContract(repeated, product?.name ?? "", true);
      }
    }
    throw error;
  } finally {
    await session.endSession();
  }
}

export async function listConsumerAddOns(userId: string): Promise<ConsumerAddOnContract[]> {
  const records = await AddOn.find({ userId }).sort({ deliveryDate: -1, createdAt: -1 }).lean();
  const productIds = [...new Set(records.map((record) => String(record.productId)))];
  const products = productIds.length ? await Product.find({ _id: { $in: productIds } }).select("_id name").lean() : [];
  const productNames = new Map(products.map((product) => [String(product._id), product.name]));
  return records.map((record) => toContract(record, productNames.get(String(record.productId)) ?? ""));
}
