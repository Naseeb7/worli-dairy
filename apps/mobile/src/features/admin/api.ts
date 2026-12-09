import type {
  AdminCustomerDetailsContract,
  AdminCustomerListItemContract,
  AdminRiderContract,
  AdminRouteDeliveryStatusContract,
  AdminTomorrowDemandContract,
  DeliveryActionContract,
  DeliveryStopContract,
  OrderContract,
} from '@worli-dairy/shared';

import { apiRequest } from '@/services/api-client';
import type { Product } from '@/features/consumer/types';

export type AdminProductInput = Pick<Product, 'name' | 'description' | 'pricePaise' | 'quantity' | 'unit' | 'isActive'>;
export type AdminProductPatch = Partial<AdminProductInput>;

export async function getTomorrowDemand(accessToken: string): Promise<AdminTomorrowDemandContract> {
  const response = await apiRequest<AdminTomorrowDemandContract>('/admin/demand/tomorrow', { accessToken });
  return response.data;
}

export async function listAdminCustomers(accessToken: string): Promise<AdminCustomerListItemContract[]> {
  const response = await apiRequest<{ customers: AdminCustomerListItemContract[] }>('/admin/customers', { accessToken });
  return response.data.customers;
}

export async function getAdminCustomer(accessToken: string, customerId: string): Promise<AdminCustomerDetailsContract> {
  const response = await apiRequest<AdminCustomerDetailsContract>(`/admin/customers/${encodeURIComponent(customerId)}`, { accessToken });
  return response.data;
}

export async function createAdminRider(accessToken: string, input: { name: string; phone: string }): Promise<AdminRiderContract> {
  const response = await apiRequest<AdminRiderContract>('/admin/riders', { method: 'POST', accessToken, body: input });
  return response.data;
}

export async function getRouteDeliveryStatus(accessToken: string): Promise<AdminRouteDeliveryStatusContract> {
  const response = await apiRequest<AdminRouteDeliveryStatusContract>('/admin/routes/delivery-status', { accessToken });
  return response.data;
}

/** Backend product routes return the existing mobile Product shape; the list endpoint includes active products only. */
export async function listAdminProducts(accessToken: string): Promise<Product[]> {
  const response = await apiRequest<Product[]>('/products', { accessToken });
  return response.data;
}

export async function createAdminProduct(accessToken: string, input: AdminProductInput): Promise<Product> {
  const response = await apiRequest<Product>('/products', { method: 'POST', accessToken, body: input });
  return response.data;
}

export async function updateAdminProduct(accessToken: string, productId: string, input: AdminProductPatch): Promise<Product> {
  const response = await apiRequest<Product>(`/products/${encodeURIComponent(productId)}`, { method: 'PATCH', accessToken, body: input });
  return response.data;
}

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
