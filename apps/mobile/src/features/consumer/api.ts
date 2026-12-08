import { apiRequest } from '@/services/api-client';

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
