import type {
  DeliveryStopContract,
  RiderAssignedRouteStateContract,
  RiderDeliveryActionRequestContract,
  RiderDeliveryActionResultContract,
  RiderTodayDeliveriesContract,
  RiderProductLoadContract,
  RiderRouteStartContract,
} from '@worli-dairy/shared';

import { apiRequest } from '@/services/api-client';

export async function listTodayDeliveries(accessToken: string): Promise<DeliveryStopContract[]> {
  const response = await apiRequest<RiderTodayDeliveriesContract>('/deliveries/today', { accessToken });
  return response.data.stops;
}

export async function getTodayDeliveriesSnapshot(accessToken: string): Promise<RiderTodayDeliveriesContract> {
  const response = await apiRequest<RiderTodayDeliveriesContract>('/deliveries/today', { accessToken });
  return response.data;
}

export async function getTodayLoadSummary(accessToken: string): Promise<RiderProductLoadContract[]> {
  const response = await apiRequest<{ products: RiderProductLoadContract[] }>('/deliveries/today/load', { accessToken });
  return response.data.products;
}

export async function getTodayAssignedRoutes(accessToken: string): Promise<RiderAssignedRouteStateContract[]> {
  const response = await apiRequest<{ routes: RiderAssignedRouteStateContract[] }>('/deliveries/routes/today', { accessToken });
  return response.data.routes;
}

export async function startAssignedRoute(accessToken: string, routeId: string): Promise<RiderRouteStartContract> {
  const response = await apiRequest<RiderRouteStartContract>(`/deliveries/routes/${encodeURIComponent(routeId)}/start`, {
    method: 'POST',
    accessToken,
  });
  return response.data;
}

export async function submitDeliveryAction(
  accessToken: string,
  orderId: string,
  request: RiderDeliveryActionRequestContract,
): Promise<RiderDeliveryActionResultContract> {
  const response = await apiRequest<RiderDeliveryActionResultContract>(
    `/deliveries/${encodeURIComponent(orderId)}/actions`,
    { method: 'POST', accessToken, body: request },
  );
  return response.data;
}
