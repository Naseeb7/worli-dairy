export const ORDER_STATUSES = ["scheduled", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface OrderLineContract {
  subscriptionId: string;
  productId: string;
  productName: string;
  productQuantity: number;
  productUnit: string;
  subscriptionQuantity: number;
  unitPricePaise: number;
  lineTotalPaise: number;
}

export interface OrderContract {
  id: string;
  userId: string;
  deliveryDate: string;
  items: OrderLineContract[];
  totalAmountPaise: number;
  status: OrderStatus;
  cancelledAt?: string;
  cancelledBy?: string;
  cancellationReason?: string;
}

export const ORDER_GENERATION_RUN_STATUSES = ["running", "completed", "failed_requires_admin_attention"] as const;
export type OrderGenerationRunStatus = (typeof ORDER_GENERATION_RUN_STATUSES)[number];

export const ORDER_GENERATION_ITEM_STATUSES = ["pending", "completed", "failed"] as const;
export type OrderGenerationItemStatus = (typeof ORDER_GENERATION_ITEM_STATUSES)[number];

export const ORDER_GENERATION_ITEM_OUTCOMES = ["included", "skipped", "failed"] as const;
export type OrderGenerationItemOutcome = (typeof ORDER_GENERATION_ITEM_OUTCOMES)[number];

export const ORDER_GENERATION_SKIP_REASONS = [
  "subscription_inactive",
  "product_unavailable",
  "not_started",
  "cancelled",
  "not_scheduled",
  "paused",
  "skipped_date",
  "wallet_ineligible",
] as const;
export type OrderGenerationSkipReason = (typeof ORDER_GENERATION_SKIP_REASONS)[number];

export interface WalletContract {
  balancePaise: number;
}

export const WALLET_TRANSACTION_TYPES = ["admin_credit", "admin_debit"] as const;
export type WalletTransactionType = (typeof WALLET_TRANSACTION_TYPES)[number];

export interface WalletTransactionContract {
  _id: string;
  userId: string;
  walletId: string;
  type: WalletTransactionType;
  amountPaise: number;
  balanceDeltaPaise: number;
  balanceAfterPaise: number;
  reason: string;
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
}
