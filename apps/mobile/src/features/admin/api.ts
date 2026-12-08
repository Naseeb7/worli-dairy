import type {
  DeliveryActionContract,
  DeliveryStopContract,
  OrderContract,
} from '@worli-dairy/shared';

import { apiRequest } from '@/services/api-client';

export type AdminDeliveryReview = {
  action: DeliveryActionContract;
  order: DeliveryStopContract | null;
};

export type AdminReviewDecision = 'approved' | 'rejected';

export type AdminReviewResult = {
  action: DeliveryActionContract;
  replayed: boolean;
};

export async function listOrdersForDate(accessToken: string, deliveryDate: string): Promise<OrderContract[]> {
  const response = await apiRequest<{ orders: OrderContract[] }>(
    `/admin/orders?deliveryDate=${encodeURIComponent(deliveryDate)}`,
    { accessToken },
  );
  return response.data.orders;
}

/** The raw mutation response confirms acceptance; callers refresh for the normalized OrderContract. */
export async function cancelOrder(accessToken: string, orderId: string, reason: string): Promise<void> {
  await apiRequest<unknown>(`/admin/orders/${encodeURIComponent(orderId)}/cancel`, {
    method: 'POST',
    accessToken,
    body: { reason },
  });
}

export async function listPendingDeliveryReviews(accessToken: string): Promise<AdminDeliveryReview[]> {
  const response = await apiRequest<{ reviews: AdminDeliveryReview[] }>('/admin/delivery-reviews', { accessToken });
  return response.data.reviews;
}

export async function listDeliveryActionHistory(accessToken: string, orderId: string): Promise<DeliveryActionContract[]> {
  const response = await apiRequest<{ actions: DeliveryActionContract[] }>(
    `/admin/deliveries/${encodeURIComponent(orderId)}/actions`,
    { accessToken },
  );
  return response.data.actions;
}

export async function reviewDeliveryAction(
  accessToken: string,
  orderId: string,
  decision: AdminReviewDecision,
  reason: string,
): Promise<AdminReviewResult> {
  const response = await apiRequest<AdminReviewResult>(
    `/admin/deliveries/${encodeURIComponent(orderId)}/review`,
    { method: 'POST', accessToken, body: { decision, reason } },
  );
  return response.data;
}
