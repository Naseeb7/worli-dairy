import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateDailySubscriptionCost } from './subscription-cost.ts';

function subscription(overrides = {}) {
  return {
    _id: 'subscription-1',
    userId: 'user-1',
    productId: 'product-1',
    quantity: 1,
    frequency: 'daily',
    startDate: '2026-01-01',
    status: 'active',
    pauseRanges: [],
    skippedDates: [],
    pendingChanges: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function product(overrides = {}) {
  return {
    _id: 'product-1',
    name: 'Milk',
    description: 'Milk',
    pricePaise: 100,
    quantity: 1,
    unit: 'L',
    isActive: true,
    ...overrides,
  };
}

function productsById(...items) {
  return new Map(items.map((item) => [item._id, item]));
}

test('calculates daily subscription cost', () => {
  assert.equal(calculateDailySubscriptionCost([subscription()], productsById(product())), 100);
});

test('calculates alternate-day cost including fractional paise', () => {
  assert.equal(
    calculateDailySubscriptionCost([subscription({ frequency: 'alternate_days' })], productsById(product({ pricePaise: 101 }))),
    50.5,
  );
});

test('calculates selected-weekday cost', () => {
  assert.equal(
    calculateDailySubscriptionCost([subscription({ frequency: 'weekdays', weekdays: [1, 3, 5] })], productsById(product({ pricePaise: 700 }))),
    300,
  );
});

test('combines multiple subscriptions', () => {
  const subscriptions = [
    subscription({ productId: 'daily' }),
    subscription({ _id: 'alternate', productId: 'alternate', frequency: 'alternate_days' }),
    subscription({ _id: 'weekdays', productId: 'weekdays', frequency: 'weekdays', weekdays: [1, 2] }),
  ];
  const products = productsById(
    product({ _id: 'daily', pricePaise: 100 }),
    product({ _id: 'alternate', pricePaise: 101 }),
    product({ _id: 'weekdays', pricePaise: 700 }),
  );

  assert.equal(calculateDailySubscriptionCost(subscriptions, products), 350.5);
});

test('returns null for missing or inactive products', () => {
  assert.equal(calculateDailySubscriptionCost([subscription()], new Map()), null);
  assert.equal(calculateDailySubscriptionCost([subscription()], productsById(product({ isActive: false }))), null);
});

test('returns null for invalid quantity or price', () => {
  assert.equal(calculateDailySubscriptionCost([subscription({ quantity: 0 })], productsById(product())), null);
  assert.equal(calculateDailySubscriptionCost([subscription({ quantity: Number.NaN })], productsById(product())), null);
  assert.equal(calculateDailySubscriptionCost([subscription()], productsById(product({ pricePaise: 0 }))), null);
  assert.equal(calculateDailySubscriptionCost([subscription()], productsById(product({ pricePaise: Number.MAX_SAFE_INTEGER + 1 }))), null);
});

test('returns null for missing, invalid, or duplicate weekdays', () => {
  assert.equal(calculateDailySubscriptionCost([subscription({ frequency: 'weekdays' })], productsById(product())), null);
  assert.equal(calculateDailySubscriptionCost([subscription({ frequency: 'weekdays', weekdays: [0] })], productsById(product())), null);
  assert.equal(calculateDailySubscriptionCost([subscription({ frequency: 'weekdays', weekdays: [1, 1] })], productsById(product())), null);
});

test('returns null for unknown frequency', () => {
  assert.equal(
    calculateDailySubscriptionCost([subscription({ frequency: 'weekly' })], productsById(product())),
    null,
  );
});

test('returns null when accumulated cost exceeds the safe numeric range', () => {
  const subscriptions = [
    subscription({ productId: 'first' }),
    subscription({ _id: 'second', productId: 'second' }),
  ];
  const products = productsById(
    product({ _id: 'first', pricePaise: Number.MAX_SAFE_INTEGER }),
    product({ _id: 'second', pricePaise: 1 }),
  );

  assert.equal(calculateDailySubscriptionCost(subscriptions, products), null);
});

test('retains fractional paise from selected-weekday frequency', () => {
  assert.equal(
    calculateDailySubscriptionCost([subscription({ frequency: 'weekdays', weekdays: [1] })], productsById(product({ pricePaise: 1 }))),
    1 / 7,
  );
});
