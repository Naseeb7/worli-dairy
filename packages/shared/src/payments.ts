export const RECHARGE_STATUSES = [
  "order_creation_pending", "order_creation_unknown", "awaiting_payment", "settled", "abandoned",
] as const;
export type RechargeStatus = (typeof RECHARGE_STATUSES)[number];

export const RECHARGE_PAYMENT_STATUSES = ["authorized", "failed", "captured", "reconciliation_required"] as const;
export type RechargePaymentStatus = (typeof RECHARGE_PAYMENT_STATUSES)[number];

export const RECHARGE_RECONCILIATION_TYPES = [
  "unknown_order", "duplicate_capture", "payment_id_reused", "payment_mismatch", "late_capture_abandoned",
] as const;
export type RechargeReconciliationType = (typeof RECHARGE_RECONCILIATION_TYPES)[number];

export interface RechargeContract {
  id: string;
  amountPaise: number;
  currency: "INR";
  status: RechargeStatus;
  razorpayOrderId?: string;
  settledPaymentId?: string;
  principalAmountPaise?: number;
  bonusAmountPaise?: number;
  settledAt?: string;
  createdAt: string;
}

export interface CreateRechargeResponseContract extends RechargeContract {
  razorpayKeyId?: string;
}

export const RECHARGE_PROVIDER_STATES = [
  "not_attempted", "failed", "authorized", "settled", "reconciliation_required", "status_unavailable",
] as const;
export type RechargeProviderState = (typeof RECHARGE_PROVIDER_STATES)[number];

export interface RechargeProviderStatusContract {
  recharge: RechargeContract;
  paymentState: RechargeProviderState;
  razorpayKeyId?: string;
}

export interface RechargeReconciliationContract {
  id: string;
  rechargeId: string;
  type: RechargeReconciliationType;
  status: "open" | "resolved";
  providerPaymentId?: string;
  providerOrderId?: string;
  createdAt: string;
  resolution?: { actorId: string; at: string; reason: string; evidence: string };
}
