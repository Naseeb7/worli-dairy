export const OFFER_TYPES = ["recharge_bonus", "order_discount"] as const;
export type OfferType = (typeof OFFER_TYPES)[number];

export const OFFER_STATUSES = ["draft", "scheduled", "active", "disabled"] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];

export const OFFER_VALUE_TYPES = ["fixed_paise", "percentage"] as const;
export type OfferValueType = (typeof OFFER_VALUE_TYPES)[number];

export const OFFER_ELIGIBILITY_AUDIENCES = ["all_customers", "new_subscriber"] as const;
export type OfferEligibilityAudience = (typeof OFFER_ELIGIBILITY_AUDIENCES)[number];
