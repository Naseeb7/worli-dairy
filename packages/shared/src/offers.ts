export const OFFER_TYPES = ["recharge_bonus", "order_discount"] as const;
export type OfferType = (typeof OFFER_TYPES)[number];

export const OFFER_STATUSES = ["draft", "scheduled", "active", "disabled"] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];

export const OFFER_VALUE_TYPES = ["fixed_paise", "percentage"] as const;
export type OfferValueType = (typeof OFFER_VALUE_TYPES)[number];

export const OFFER_ELIGIBILITY_AUDIENCES = ["all_customers", "new_subscriber"] as const;
export type OfferEligibilityAudience = (typeof OFFER_ELIGIBILITY_AUDIENCES)[number];

export interface AdminOfferContract {
  id: string;
  name: string;
  description?: string;
  type: OfferType;
  status: OfferStatus;
  valueType: OfferValueType;
  value: number;
  eligibilityAudience: OfferEligibilityAudience;
  startsAt: string;
  endsAt: string;
  perCustomerUsageLimit: number;
  currentlyAvailable: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OfferCustomerUsageReportContract {
  userId: string;
  redemptionCount: number;
  totalDiscountPaise: number;
  totalRechargeBonusPaise: number;
}

export interface OfferUsageReportContract {
  offerId: string;
  redemptionCount: number;
  totalDiscountPaise: number;
  totalRechargeBonusPaise: number;
  customers: OfferCustomerUsageReportContract[];
}

export interface ConsumerOfferContract {
  id: string;
  name: string;
  description?: string;
  type: OfferType;
  valueType: OfferValueType;
  value: number;
  eligibilityAudience: OfferEligibilityAudience;
  startsAt: string;
  endsAt: string;
  estimatedSavingsPaise: number;
  selectedForTransaction: boolean;
}
