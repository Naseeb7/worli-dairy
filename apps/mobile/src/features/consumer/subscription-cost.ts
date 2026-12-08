import type { Product, Subscription } from './types';

export function calculateDailySubscriptionCost(
  subscriptions: Subscription[],
  productById: Map<string, Product>,
): number | null {
  let dailyCostPaise = 0;

  for (const subscription of subscriptions) {
    const product = productById.get(subscription.productId);
    if (!product || !product.isActive || !Number.isSafeInteger(product.pricePaise) || product.pricePaise <= 0 ||
      !Number.isSafeInteger(subscription.quantity) || subscription.quantity <= 0) {
      return null;
    }

    const deliveryCostPaise = product.pricePaise * subscription.quantity;
    if (!Number.isSafeInteger(deliveryCostPaise)) return null;

    switch (subscription.frequency) {
      case 'daily':
        dailyCostPaise += deliveryCostPaise;
        break;
      case 'alternate_days':
        dailyCostPaise += deliveryCostPaise / 2;
        break;
      case 'weekdays': {
        const weekdays = subscription.weekdays;
        if (!weekdays?.length || weekdays.some((day) => !Number.isInteger(day) || day < 1 || day > 7) ||
          new Set(weekdays).size !== weekdays.length) {
          return null;
        }
        dailyCostPaise += deliveryCostPaise * weekdays.length / 7;
        break;
      }
      default:
        return null;
    }

    if (!Number.isFinite(dailyCostPaise) || dailyCostPaise > Number.MAX_SAFE_INTEGER) return null;
  }

  return Number.isFinite(dailyCostPaise) && dailyCostPaise <= Number.MAX_SAFE_INTEGER ? dailyCostPaise : null;
}
