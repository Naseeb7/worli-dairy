import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().default(5000),
  MONGODB_URI: z.string().min(1),
  JWT_SECRET: z.string().min(32),
  JWT_EXPIRES_IN: z.string().default("1d"),
  ORDER_GENERATION_SECRET: z.string().min(32),
  RAZORPAY_KEY_ID: z.string().startsWith("rzp_test_").optional(),
  RAZORPAY_KEY_SECRET: z.string().min(1).optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().min(1).optional(),
  RECHARGE_MIN_AMOUNT_PAISE: z.coerce.number().int().safe().positive().default(100),
  RECHARGE_MAX_AMOUNT_PAISE: z.coerce.number().int().safe().positive().default(1_000_000),
});

export const env = envSchema.superRefine((value, context) => {
  if (value.RECHARGE_MAX_AMOUNT_PAISE < value.RECHARGE_MIN_AMOUNT_PAISE) {
    context.addIssue({ code: "custom", path: ["RECHARGE_MAX_AMOUNT_PAISE"], message: "Maximum recharge amount must be at least the minimum" });
  }
  if (Boolean(value.RAZORPAY_KEY_ID) !== Boolean(value.RAZORPAY_KEY_SECRET)) {
    context.addIssue({ code: "custom", path: ["RAZORPAY_KEY_SECRET"], message: "Razorpay key ID and API secret must be configured together" });
  }
}).parse(process.env);
