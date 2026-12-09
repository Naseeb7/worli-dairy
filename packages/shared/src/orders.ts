export const ORDER_STATUSES = ["scheduled", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const DELIVERY_STATUSES = ["open", "delivered", "not_delivered", "pending_review"] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const DELIVERY_OUTCOMES = ["delivered", "not_delivered"] as const;
export type DeliveryOutcome = (typeof DELIVERY_OUTCOMES)[number];

export const DELIVERY_ACTION_STATUSES = ["accepted", "pending_review", "approved", "rejected"] as const;
export type DeliveryActionStatus = (typeof DELIVERY_ACTION_STATUSES)[number];

export const RIDER_NOT_DELIVERED_REASONS = [
  "customer unavailable",
  "gate locked",
  "address not found",
] as const;
export type RiderNotDeliveredReason = (typeof RIDER_NOT_DELIVERED_REASONS)[number];

export const DELIVERY_NOT_DELIVERED_REASONS = [
  ...RIDER_NOT_DELIVERED_REASONS,
  "missed delivery window",
] as const;
export type DeliveryNotDeliveredReason = (typeof DELIVERY_NOT_DELIVERED_REASONS)[number];

export interface DeliveryGpsEvidence {
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
}

export interface DeliveryActionContract {
  id: string;
  orderId: string;
  source: "rider" | "system";
  riderId?: string;
  outcome: DeliveryOutcome;
  reason?: DeliveryNotDeliveredReason;
  status: DeliveryActionStatus;
  deviceTimestamp?: string;
  serverReceivedAt: string;
  effectiveAt?: string;
  processedAt?: string;
  gps?: DeliveryGpsEvidence;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewDecision?: "approved" | "rejected";
  reviewReason?: string;
}

export type RiderDeliveryActionRequestContract =
  | {
      idempotencyKey: string;
      outcome: Extract<DeliveryOutcome, "delivered">;
      deviceTimestamp: string;
      gps: DeliveryGpsEvidence;
      reason?: never;
    }
  | {
      idempotencyKey: string;
      outcome: Extract<DeliveryOutcome, "not_delivered">;
      reason: RiderNotDeliveredReason;
      deviceTimestamp?: string;
      gps?: DeliveryGpsEvidence;
    };

export interface RiderDeliveryActionResultContract {
  action: DeliveryActionContract;
  replayed: boolean;
}

export type RiderDeliveryWindowState = "not_open" | "open" | "closed";

export interface RiderDeliveryWindowContract {
  state: RiderDeliveryWindowState;
  deliveryDate: string;
  timezone: string;
  opensAt: string;
  closesAt: string;
  issuedAt: string;
}

export interface RiderTodayDeliveriesContract {
  stops: DeliveryStopContract[];
  deliveryWindow: RiderDeliveryWindowContract;
}

export interface DeliveryStopContract {
  orderId: string;
  userId: string;
  customer: { id: string; name: string; phone: string; address?: string; deliveryInstructions?: string };
  deliveryDate: string;
  deliveryStatus: DeliveryStatus;
  deliveredAt?: string;
  subtotalAmountPaise?: number;
  discountAmountPaise?: number;
  totalAmountPaise: number;
  offerRedemptionId?: string;
  items: OrderLineContract[];
  notDeliveredReason?: DeliveryNotDeliveredReason;
  assignedRiderId?: string;
  assignedRouteId?: string;
  routeName?: string;
  routeStopOrder?: number;
}

export interface OrderLineContract {
  subscriptionId?: string;
  addOnId?: string;
  productId: string;
  productName: string;
  productQuantity: number;
  productUnit: string;
  subscriptionQuantity: number;
  unitPricePaise: number;
  lineTotalPaise: number;
}

export type ConsumerCalendarStatus = "upcoming" | "pending_review" | "delivered" | "skipped" | "not_delivered" | "cancelled";
export interface ConsumerCalendarEntry {
  deliveryDate: string;
  status: ConsumerCalendarStatus;
  orderId?: string;
  deliveredAt?: string;
  reason?: string;
  items?: Array<{ productId: string; productName: string; quantity: number; unit: string }>;
  totalAmountPaise?: number;
  subtotalAmountPaise?: number;
  discountAmountPaise?: number;
  offerRedemptionId?: string;
}

export interface ConsumerUpcomingDeliveryContract {
  businessDate: string;
  deliveryDate: string | null;
  entries: ConsumerCalendarEntry[];
}

export interface ConsumerAddOnContract {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  deliveryDate: string;
  status: "pending" | "included" | "product_unavailable" | "wallet_ineligible";
  orderId?: string;
  replayed?: boolean;
}

export interface ConsumerDeliveryInstructionsContract {
  address?: string;
  deliveryInstructions?: string;
}

export interface OrderContract {
  id: string;
  userId: string;
  deliveryDate: string;
  items: OrderLineContract[];
  subtotalAmountPaise?: number;
  discountAmountPaise?: number;
  totalAmountPaise: number;
  offerRedemptionId?: string;
  status: OrderStatus;
  deliveryStatus?: DeliveryStatus;
  deliveredAt?: string;
  assignedRiderId?: string;
  assignedRouteId?: string;
  routeName?: string;
  routeStopOrder?: number;
  notDeliveredReason?: DeliveryNotDeliveredReason;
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

export const WALLET_TRANSACTION_TYPES = [
  "admin_credit", "admin_debit", "delivery_debit", "recharge_principal_credit", "recharge_bonus_credit", "reward_credit",
] as const;
export type WalletTransactionType = (typeof WALLET_TRANSACTION_TYPES)[number];

export interface WalletTransactionContract {
  _id: string;
  userId: string;
  walletId: string;
  rechargeId?: string;
  orderId?: string;
  offerRedemptionId?: string;
  subtotalAmountPaise?: number;
  discountAmountPaise?: number;
  type: WalletTransactionType;
  amountPaise: number;
  balanceDeltaPaise: number;
  balanceAfterPaise: number;
  reason: string;
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
}
