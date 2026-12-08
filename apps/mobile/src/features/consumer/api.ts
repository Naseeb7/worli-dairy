import { apiRequest } from '@/services/api-client';

import type { CreateRechargeResponseContract, RechargeContract } from '@worli-dairy/shared';
import type { Product, Subscription, SubscriptionFrequency, Wallet, WalletTransaction } from './types';

export type CreateSubscriptionInput = {
  productId: string;
  quantity: number;
  frequency: SubscriptionFrequency;
  weekdays?: number[];
  startDate?: string;
};

export type UpdateSubscriptionInput = Partial<Pick<CreateSubscriptionInput, 'productId' | 'quantity' | 'frequency' | 'weekdays'>>;

export async function listProducts(): Promise<Product[]> {
  const response = await apiRequest<Product[]>('/products');
  return response.data;
}

export async function listSubscriptions(accessToken: string): Promise<Subscription[]> {
  const response = await apiRequest<Subscription[]>('/subscriptions', { accessToken });
  return response.data;
}

export async function createSubscription(accessToken: string, input: CreateSubscriptionInput): Promise<Subscription> {
  const response = await apiRequest<Subscription>('/subscriptions', {
    method: 'POST',
    accessToken,
    body: input,
  });
  return response.data;
}

export async function getSubscription(accessToken: string, id: string): Promise<Subscription> {
  const response = await apiRequest<Subscription>(`/subscriptions/${encodeURIComponent(id)}`, { accessToken });
  return response.data;
}

export async function updateSubscription(accessToken: string, id: string, input: UpdateSubscriptionInput): Promise<Subscription> {
  const response = await apiRequest<Subscription>(`/subscriptions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    accessToken,
    body: input,
  });
  return response.data;
}

export async function pauseSubscription(
  accessToken: string,
  id: string,
  input: { startDate: string; endDate: string },
): Promise<Subscription> {
  const response = await apiRequest<Subscription>(`/subscriptions/${encodeURIComponent(id)}/pause`, {
    method: 'POST', accessToken, body: input,
  });
  return response.data;
}

export async function resumeSubscription(accessToken: string, id: string, date?: string): Promise<Subscription> {
  const response = await apiRequest<Subscription>(`/subscriptions/${encodeURIComponent(id)}/resume`, {
    method: 'POST', accessToken, body: date ? { date } : {},
  });
  return response.data;
}

export async function skipDelivery(accessToken: string, id: string, date: string): Promise<Subscription> {
  const response = await apiRequest<Subscription>(`/subscriptions/${encodeURIComponent(id)}/skip`, {
    method: 'POST', accessToken, body: { date },
  });
  return response.data;
}

export async function cancelSubscription(accessToken: string, id: string): Promise<Subscription> {
  const response = await apiRequest<Subscription>(`/subscriptions/${encodeURIComponent(id)}/cancel`, {
    method: 'POST', accessToken,
  });
  return response.data;
}

export async function getWallet(accessToken: string): Promise<Wallet> {
  const response = await apiRequest<Wallet>('/wallet', { accessToken });
  return response.data;
}

export async function listWalletTransactions(accessToken: string): Promise<WalletTransaction[]> {
  const response = await apiRequest<WalletTransaction[]>('/wallet/transactions', { accessToken });
  return response.data;
}

export type RechargeVerificationInput = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

export type RechargeVerificationResult = {
  outcome: 'processed' | 'reconciliation_required' | 'ignored';
  rechargeId?: string;
  paymentStatus?: 'authorized' | 'failed' | 'captured' | 'reconciliation_required';
};

export async function createWalletRecharge(
  accessToken: string,
  input: { amountPaise: number; idempotencyKey: string },
): Promise<CreateRechargeResponseContract> {
  const response = await apiRequest<CreateRechargeResponseContract>('/wallet/recharges', {
    method: 'POST', accessToken, body: input,
  });
  return response.data;
}

export async function listWalletRecharges(accessToken: string): Promise<RechargeContract[]> {
  const response = await apiRequest<{ recharges: RechargeContract[] }>('/wallet/recharges', { accessToken });
  return response.data.recharges;
}

export async function getWalletRecharge(accessToken: string, rechargeId: string): Promise<RechargeContract> {
  const response = await apiRequest<RechargeContract>(`/wallet/recharges/${encodeURIComponent(rechargeId)}`, { accessToken });
  return response.data;
}

export async function verifyWalletRecharge(
  accessToken: string,
  rechargeId: string,
  input: RechargeVerificationInput,
): Promise<RechargeVerificationResult> {
  const response = await apiRequest<RechargeVerificationResult>(
    `/wallet/recharges/${encodeURIComponent(rechargeId)}/verify`,
    { method: 'POST', accessToken, body: input },
  );
  return response.data;
}
