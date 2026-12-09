export interface AdminTomorrowDemandContract {
  deliveryDate: string;
  locked: boolean;
  generationStatus: "not_started" | "running" | "completed" | "failed_requires_admin_attention";
  ready: boolean;
  generatedAt?: string;
  products: Array<{
    productId: string;
    productName: string;
    productQuantity: number;
    productUnit: string;
    quantity: number;
  }>;
  skipped: { subscriptions: number; addOns: number };
}

export interface AdminCustomerListItemContract {
  id: string;
  name: string;
  phone: string;
  isActive: boolean;
  address?: string;
  deliveryInstructions?: string;
  createdAt: string;
}

export interface AdminCustomerSubscriptionContract {
  id: string;
  productId: string;
  product: null | { name: string; pricePaise: number; quantity: number; unit: string; isActive: boolean };
  quantity: number;
  frequency: "daily" | "alternate_days" | "weekdays";
  weekdays?: number[];
  startDate: string;
  status: "active" | "cancelled" | "product_unavailable";
  pauseRanges: Array<{ startDate: string; endDate: string }>;
  skippedDates: string[];
  pendingChanges: Array<{ effectiveDate: string; changes: Record<string, unknown> }>;
  createdAt: string;
  updatedAt: string;
}

export interface AdminCustomerDetailsContract extends AdminCustomerListItemContract {
  walletBalancePaise: number;
  subscriptions: AdminCustomerSubscriptionContract[];
}

export interface AdminRiderContract {
  id: string;
  name: string;
  phone: string;
  role: "rider";
  isActive: boolean;
  createdAt: string;
}

export interface AdminRouteDeliveryStatusContract {
  deliveryDate: string;
  updatedAt: string;
  routes: Array<{
    routeId: string;
    routeName: string;
    riderId: string;
    riderName: string;
    delivered: number;
    pending: number;
    notDelivered: number;
  }>;
}
