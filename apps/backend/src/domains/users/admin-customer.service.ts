import mongoose from "mongoose";
import { API_ERROR_CODES, type AdminCustomerDetailsContract, type AdminCustomerListItemContract, type AdminRiderContract } from "@worli-dairy/shared";
import { AppError } from "../../middleware/error-handler";
import { normalizePhone } from "../auth/auth.service";
import { Product } from "../products/product.model";
import { Subscription } from "../subscriptions/subscription.model";
import { Wallet } from "../wallet/wallet.model";
import { User } from "./user.model";

function customerListItem(user: any): AdminCustomerListItemContract {
  return {
    id: String(user._id),
    name: user.name,
    phone: user.phone,
    isActive: user.isActive,
    ...(user.address ? { address: user.address } : {}),
    ...(user.deliveryInstructions ? { deliveryInstructions: user.deliveryInstructions } : {}),
    createdAt: user.createdAt.toISOString(),
  };
}

export async function listAdminCustomers(): Promise<AdminCustomerListItemContract[]> {
  const customers = await User.find({ role: "consumer" })
    .select("name phone isActive address deliveryInstructions createdAt")
    .sort({ name: 1, _id: 1 })
    .lean();
  return customers.map(customerListItem);
}

export async function getAdminCustomer(customerId: string): Promise<AdminCustomerDetailsContract> {
  if (!mongoose.isValidObjectId(customerId)) throw new AppError(404, API_ERROR_CODES.NOT_FOUND, "Customer not found");
  const customer = await User.findOne({ _id: customerId, role: "consumer" })
    .select("name phone isActive address deliveryInstructions createdAt")
    .lean();
  if (!customer) throw new AppError(404, API_ERROR_CODES.NOT_FOUND, "Customer not found");

  const [subscriptions, wallet] = await Promise.all([
    Subscription.find({ userId: customer._id }).sort({ createdAt: -1 }).lean(),
    Wallet.findOne({ userId: customer._id }).select("balancePaise").lean(),
  ]);
  const products = await Product.find({ _id: { $in: subscriptions.map((subscription) => subscription.productId) } })
    .select("name pricePaise quantity unit isActive")
    .lean();
  const productById = new Map(products.map((product) => [String(product._id), product]));

  return {
    ...customerListItem(customer),
    walletBalancePaise: wallet?.balancePaise ?? 0,
    subscriptions: subscriptions.map((subscription) => {
      const product = productById.get(String(subscription.productId));
      return {
        id: String(subscription._id),
        productId: String(subscription.productId),
        product: product ? {
          name: product.name,
          pricePaise: product.pricePaise,
          quantity: product.quantity,
          unit: product.unit,
          isActive: product.isActive,
        } : null,
        quantity: subscription.quantity,
        frequency: subscription.frequency,
        ...(subscription.weekdays ? { weekdays: subscription.weekdays } : {}),
        startDate: subscription.startDate,
        status: subscription.status,
        pauseRanges: subscription.pauseRanges,
        skippedDates: subscription.skippedDates,
        pendingChanges: subscription.pendingChanges.map((change: any) => ({ effectiveDate: change.effectiveDate, changes: change.changes })),
        createdAt: subscription.createdAt.toISOString(),
        updatedAt: subscription.updatedAt.toISOString(),
      };
    }),
  };
}

export async function createAdminRider(nameInput: string, phoneInput: string): Promise<AdminRiderContract> {
  const phone = normalizePhone(phoneInput);
  try {
    const [rider] = await User.create([{ name: nameInput.trim(), phone, role: "rider", isActive: true }]);
    return {
      id: String(rider._id),
      name: rider.name,
      phone: rider.phone,
      role: "rider",
      isActive: rider.isActive,
      createdAt: rider.createdAt.toISOString(),
    };
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
      throw new AppError(409, API_ERROR_CODES.USER_PHONE_EXISTS, "A user with this phone number already exists");
    }
    throw error;
  }
}
