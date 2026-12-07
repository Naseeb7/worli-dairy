import { AppError } from "../../middleware/error-handler";
import { User } from "../users/user.model";
import { env } from "../../config/env";
import jwt from "jsonwebtoken";
import type { UserIdentity } from "../../middleware/authenticate";

export const DEMO_OTP = "123456";
export const normalizePhone = (phone: string): string => phone.replace(/\D/g, "");

export async function requestOtp(phoneInput: string): Promise<{ message: string }> {
  const phone = normalizePhone(phoneInput);
  const user = await User.findOne({ phone, isActive: true }).select("_id");
  if (!user) throw new AppError(401, "AUTHENTICATION_FAILED", "Unable to authenticate with those credentials");
  return { message: "Use the documented assignment OTP to continue" };
}

export async function verifyOtp(phoneInput: string, otp: string): Promise<{ token: string }> {
  if (otp !== DEMO_OTP) throw new AppError(401, "INVALID_OTP", "The OTP is invalid");
  const user = await User.findOne({ phone: normalizePhone(phoneInput), isActive: true });
  if (!user) throw new AppError(401, "AUTHENTICATION_FAILED", "Unable to authenticate with those credentials");
  const token = jwt.sign({ sub: user.id }, env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions["expiresIn"] });
  return { token };
}

export async function getCurrentUser(userId: string): Promise<UserIdentity> {
  const user = await User.findById(userId).lean();
  if (!user || !user.isActive || !["consumer", "rider", "admin"].includes(user.role)) {
    throw new AppError(401, "SESSION_INVALIDATED", "User session is no longer valid");
  }
  return { id: String(user._id), name: user.name, phone: user.phone, role: user.role as UserIdentity["role"] };
}
