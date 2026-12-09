import type {
  AdminOfferContract,
  AdminRewardConfigurationContract,
  AdminCustomerDetailsContract,
  AdminCustomerListItemContract,
  AdminRiderContract,
  AdminRouteDeliveryStatusContract,
  AdminTomorrowDemandContract,
  DeliveryActionContract,
  DeliveryStopContract,
  OrderContract,
  OfferUsageReportContract,
  RiderRouteContract,
  RiderRouteCreatedContract,
  RouteStopsUpdatedContract,
  UserRole,
} from '@worli-dairy/shared';

import { apiRequest } from '@/services/api-client';
import type { Product } from '@/features/consumer/types';

export type AdminProductInput = Pick<Product, 'name' | 'description' | 'pricePaise' | 'quantity' | 'unit' | 'isActive'>;
export type AdminProductPatch = Partial<AdminProductInput>;

export type AdminUserAssignmentRecord = {
  _id: string;
  name: string;
  phone: string;
  role: UserRole;
  isActive: boolean;
  assignedRiderId?: string;
  assignedRouteId?: string;
  routeStopOrder?: number;
};

export type AdminRouteInput = { name: string; riderId: string };
export type AdminRoutePatch = {
  name?: string;
  riderId?: string;
  isActive?: boolean;
  reason?: string;
  confirmStartedRoute?: boolean;
};
export type AdminCustomerRiderAssignment = {
  id: string;
  name: string;
  role: 'consumer';
  riderId?: string;
  routeId?: string;
  stopOrder?: number;
};

export type AdminOfferInput = Pick<AdminOfferContract,
  'name' | 'type' | 'status' | 'valueType' | 'value' | 'eligibilityAudience' | 'startsAt' | 'endsAt' | 'perCustomerUsageLimit'
> & Pick<AdminOfferContract, 'description'>;
export type AdminOfferPatch = Partial<AdminOfferInput>;
export type AdminBusinessSettings = {
  _id: 'app';
  subscriptionCutoff: string;
  riderLockout: string;
  timezone: string;
  pendingRevision: null | {
    revision: number;
    effectiveAt: string;
    subscriptionCutoff: string;
    riderLockout: string;
    timezone: string;
  };
  createdAt?: string;
  updatedAt?: string;
};

export async function listAdminRoutes(accessToken: string): Promise<RiderRouteContract[]> {
  const response = await apiRequest<{ routes: RiderRouteContract[] }>('/admin/routes', { accessToken });
  return response.data.routes;
}

export async function listAdminUsers(accessToken: string): Promise<AdminUserAssignmentRecord[]> {
  const response = await apiRequest<AdminUserAssignmentRecord[]>('/users', { accessToken });
  return response.data;
}

export async function createAdminRoute(accessToken: string, input: AdminRouteInput): Promise<RiderRouteCreatedContract> {
  const response = await apiRequest<RiderRouteCreatedContract>('/admin/routes', { method: 'POST', accessToken, body: input });
  return response.data;
}

export async function updateAdminRoute(accessToken: string, routeId: string, input: AdminRoutePatch): Promise<RiderRouteCreatedContract> {
  const response = await apiRequest<RiderRouteCreatedContract>(`/admin/routes/${encodeURIComponent(routeId)}`, { method: 'PATCH', accessToken, body: input });
  return response.data;
}

export async function replaceAdminRouteStops(
  accessToken: string,
  routeId: string,
  input: { customerIds: string[]; reason: string; confirmStartedRoute: boolean },
): Promise<RouteStopsUpdatedContract> {
  const response = await apiRequest<RouteStopsUpdatedContract>(`/admin/routes/${encodeURIComponent(routeId)}/stops`, { method: 'PUT', accessToken, body: input });
  return response.data;
}

export async function assignAdminCustomerToRider(
  accessToken: string,
  customerId: string,
  input: { riderId: string | null; reason: string; confirmStartedRoute: boolean },
): Promise<AdminCustomerRiderAssignment> {
  const response = await apiRequest<AdminCustomerRiderAssignment>(`/admin/users/${encodeURIComponent(customerId)}/rider`, { method: 'PATCH', accessToken, body: input });
  return response.data;
}

export async function listAdminOffers(accessToken: string): Promise<AdminOfferContract[]> {
  const response = await apiRequest<{ offers: AdminOfferContract[] }>('/admin/offers', { accessToken });
  return response.data.offers;
}

export async function getAdminOfferUsage(accessToken: string, offerId: string): Promise<OfferUsageReportContract> {
  const response = await apiRequest<OfferUsageReportContract>(`/admin/offers/${encodeURIComponent(offerId)}/usage`, { accessToken });
  return response.data;
}

export async function createAdminOffer(accessToken: string, input: AdminOfferInput): Promise<AdminOfferContract> {
  const response = await apiRequest<AdminOfferContract>('/admin/offers', { method: 'POST', accessToken, body: input });
  return response.data;
}

export async function updateAdminOffer(accessToken: string, offerId: string, input: AdminOfferPatch): Promise<AdminOfferContract> {
  const response = await apiRequest<AdminOfferContract>(`/admin/offers/${encodeURIComponent(offerId)}`, { method: 'PATCH', accessToken, body: input });
  return response.data;
}

export async function getAdminRewardConfiguration(accessToken: string): Promise<AdminRewardConfigurationContract> {
  const response = await apiRequest<AdminRewardConfigurationContract>('/admin/rewards/configuration', { accessToken });
  return response.data;
}

export async function updateAdminRewardConfiguration(
  accessToken: string,
  milestones: AdminRewardConfigurationContract['milestones'],
): Promise<AdminRewardConfigurationContract> {
  const response = await apiRequest<AdminRewardConfigurationContract>('/admin/rewards/configuration', { method: 'PUT', accessToken, body: { milestones } });
  return response.data;
}

export async function getAdminBusinessSettings(accessToken: string): Promise<AdminBusinessSettings> {
  const response = await apiRequest<AdminBusinessSettings>('/settings', { accessToken });
  return response.data;
}

export async function updateAdminBusinessSettings(
  accessToken: string,
  input: Pick<AdminBusinessSettings, 'subscriptionCutoff' | 'riderLockout'>,
): Promise<AdminBusinessSettings> {
  const response = await apiRequest<AdminBusinessSettings>('/settings', { method: 'PATCH', accessToken, body: input });
  return response.data;
}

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
