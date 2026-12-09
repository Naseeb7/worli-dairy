import { Buffer } from "node:buffer";
import { env } from "../../config/env";
import { API_ERROR_CODES } from "@worli-dairy/shared";
import { AppError } from "../../middleware/error-handler";
import { verifyWebhookSignature } from "./payment-signatures";

export type RazorpayOrder = {
  id: string;
  amount: number;
  currency: string;
  receipt?: string | null;
  status?: string;
};

export type RazorpayPayment = {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: "created" | "authorized" | "captured" | "refunded" | "failed";
  captured?: boolean;
  created_at?: number;
};

function credentials() {
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    throw new AppError(503, API_ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE, "Payment provider is not configured");
  }
  if (!env.RAZORPAY_KEY_ID.startsWith("rzp_test_")) {
    throw new AppError(503, API_ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE, "Only Razorpay Test Mode credentials are accepted");
  }
  return {
    keyId: env.RAZORPAY_KEY_ID,
    authorization: `Basic ${Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString("base64")}`,
  };
}

async function request<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const { authorization } = credentials();
  let response: Response;
  try {
    response = await fetch(`https://api.razorpay.com/v1${path}`, {
      method: init.method ?? "GET",
      headers: { authorization, "content-type": "application/json" },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new AppError(503, API_ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE, "Payment provider request could not be completed");
  }
  if (!response.ok) {
    throw new AppError(503, API_ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE, "Payment provider request failed");
  }
  return response.json() as Promise<T>;
}

export function getRazorpayPublicKeyId(): string {
  return credentials().keyId;
}

export function createRazorpayOrder(input: { amountPaise: number; receipt: string }): Promise<RazorpayOrder> {
  return request<RazorpayOrder>("/orders", {
    method: "POST",
    body: { amount: input.amountPaise, currency: "INR", receipt: input.receipt, notes: { recharge_receipt: input.receipt } },
  });
}

export async function findRazorpayOrdersByReceipt(receipt: string): Promise<RazorpayOrder[]> {
  const result = await request<{ items?: RazorpayOrder[] }>(`/orders?receipt=${encodeURIComponent(receipt)}&count=100`);
  return result.items ?? [];
}

export function fetchRazorpayPayment(paymentId: string): Promise<RazorpayPayment> {
  return request<RazorpayPayment>(`/payments/${encodeURIComponent(paymentId)}`);
}

export function fetchRazorpayOrder(orderId: string): Promise<RazorpayOrder> {
  return request<RazorpayOrder>(`/orders/${encodeURIComponent(orderId)}`);
}

export async function fetchRazorpayOrderPayments(orderId: string): Promise<RazorpayPayment[]> {
  const payments: RazorpayPayment[] = [];
  const count = 100;
  for (let skip = 0; ; skip += count) {
    const result = await request<{ items?: RazorpayPayment[] }>(
      `/orders/${encodeURIComponent(orderId)}/payments?count=${count}&skip=${skip}`,
    );
    const page = result.items ?? [];
    payments.push(...page);
    if (page.length < count) return payments;
  }
}

export function verifyRazorpayWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean {
  return verifyWebhookSignature(rawBody, signature, env.RAZORPAY_WEBHOOK_SECRET);
}
