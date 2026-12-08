import type { WalletTransactionType } from '@/types/api';

export type Product = {
  _id: string;
  name: string;
  description: string;
  pricePaise: number;
  quantity: number;
  unit: string;
  isActive: boolean;
};

export type SubscriptionFrequency = 'daily' | 'alternate_days' | 'weekdays';

export type Subscription = {
  _id: string;
  userId: string;
  productId: string;
  quantity: number;
  frequency: SubscriptionFrequency;
  weekdays?: number[];
  startDate: string;
  status: 'active' | 'cancelled' | 'product_unavailable';
  pauseRanges: { startDate: string; endDate: string }[];
  skippedDates: string[];
  pendingChanges: {
    effectiveDate: string;
    changes: {
      productId?: string;
      quantity?: number;
      frequency?: SubscriptionFrequency;
      weekdays?: number[];
      status?: 'cancelled';
    };
  }[];
  createdAt: string;
  updatedAt: string;
};
export type Wallet = { balancePaise: number };

export type WalletTransaction = {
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
};
