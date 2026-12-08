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
}

export const ORDER_GENERATION_RUN_STATUSES = ["running", "completed", "failed_requires_admin_attention"] as const;
export type OrderGenerationRunStatus = (typeof ORDER_GENERATION_RUN_STATUSES)[number];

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
