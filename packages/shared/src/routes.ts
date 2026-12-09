export interface RiderRouteContract {
  id: string;
  name: string;
  riderId: string;
  riderName: string;
  isActive: boolean;
  customers: Array<{ id: string; name: string; stopOrder: number }>;
}

export interface RiderRouteCreatedContract {
  id: string;
  name: string;
  riderId: string;
  isActive: boolean;
}

export interface RouteStopsUpdatedContract {
  routeId: string;
  customerIds: string[];
  updated: boolean;
}

export interface RiderRouteStartContract {
  routeId: string;
  deliveryDate: string;
  startedAt: string;
}

export interface RiderAssignedRouteStateContract {
  routeId: string;
  routeName: string;
  deliveryDate: string;
  startedAt?: string;
}

export interface RouteAssignmentAuditContract {
  id: string;
  kind: "customer_assignment" | "order_reassignment";
  customerId: string;
  orderId?: string;
  previous: { riderId?: string; routeId?: string; stopOrder?: number };
  next: { riderId?: string; routeId?: string; stopOrder?: number };
  adminId: string;
  reason: string;
  occurredAt: string;
}

export interface RiderProductLoadContract {
  productId: string;
  productName: string;
  productUnit: string;
  packageCount: number;
  quantity: number;
}

export interface CustomerAssignmentContract {
  customerId: string;
  riderId?: string;
  routeId?: string;
  stopOrder?: number;
}

export interface OrderReassignmentContract {
  orderId: string;
  previous: CustomerAssignmentContract;
  next: CustomerAssignmentContract;
  reason: string;
  routeName?: string;
}

export interface UnassignedOrderContract {
  id: string;
  userId: string;
  deliveryDate: string;
  subtotalAmountPaise?: number;
  discountAmountPaise?: number;
  totalAmountPaise: number;
  offerRedemptionId?: string;
  deliveryStatus: string;
  items: Array<{ productId: string; productName: string; quantity: number; unit: string }>;
}
