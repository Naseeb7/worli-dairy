import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

async function importTypeScriptSource(source) {
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(output).toString('base64')}`);
}

test('Admin operations APIs use verified endpoints, response envelopes and request payloads', async (t) => {
  const previousBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  const previousFetch = globalThis.fetch;
  process.env.EXPO_PUBLIC_API_BASE_URL = 'http://localhost:5000/api/v1';
  const calls = [];
  const offer = { id: 'offer-1', name: 'Offer', type: 'order_discount', status: 'draft', valueType: 'fixed_paise', value: 250, eligibilityAudience: 'all_customers', startsAt: '2026-08-01T00:00:00+05:30', endsAt: '2026-08-31T23:59:00+05:30', perCustomerUsageLimit: 3, currentlyAvailable: false, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
  const settings = { _id: 'app', subscriptionCutoff: '20:00', riderLockout: '07:00', timezone: 'Asia/Kolkata', pendingRevision: null };
  const payloads = [
    { routes: [{ id: 'route-1', name: 'North', riderId: 'rider-1', riderName: 'Rider', isActive: true, customers: [] }] },
    [{ _id: 'rider-1', name: 'Rider', phone: '1234567890', role: 'rider', isActive: true }],
    { id: 'customer-1', name: 'Customer', role: 'consumer', riderId: 'rider-1' },
    { id: 'route-2', name: 'South', riderId: 'rider-1', isActive: true },
    { id: 'route-2', name: 'South Route', riderId: 'rider-1', isActive: true },
    { routeId: 'route-1', customerIds: ['customer-1'], updated: true },
    { offers: [offer] },
    { offerId: 'offer-1', redemptionCount: 2, totalDiscountPaise: 500, totalRechargeBonusPaise: 0, customers: [] },
    { ...offer, id: 'offer-2', name: 'Created' },
    { ...offer, name: 'Updated' },
    { revision: 4, milestones: [7, 30, 90].map((deliveryCount) => ({ deliveryCount, rewardType: 'wallet_credit', enabled: deliveryCount === 7, ...(deliveryCount === 7 ? { valuePaise: 700 } : {}) })) },
    { revision: 5, milestones: [7, 30, 90].map((deliveryCount) => ({ deliveryCount, rewardType: 'wallet_credit', enabled: deliveryCount === 7, ...(deliveryCount === 7 ? { valuePaise: 800 } : {}) })) },
    settings,
    { ...settings, subscriptionCutoff: '19:30' },
  ];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify({ success: true, data: payloads[calls.length - 1] }), { status: 200 });
  };
  t.after(() => {
    globalThis.fetch = previousFetch;
    if (previousBaseUrl === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
    else process.env.EXPO_PUBLIC_API_BASE_URL = previousBaseUrl;
  });

  const clientSource = await readFile(new URL('../../services/api-client.ts', import.meta.url), 'utf8');
  const clientUrl = `data:text/javascript;base64,${Buffer.from(ts.transpileModule(clientSource, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText).toString('base64')}`;
  const apiSource = await readFile(new URL('./api.ts', import.meta.url), 'utf8');
  const api = await importTypeScriptSource(apiSource.replace("'@/services/api-client'", JSON.stringify(clientUrl)));

  assert.equal((await api.listAdminRoutes('token'))[0].id, 'route-1');
  assert.equal((await api.listAdminUsers('token'))[0].role, 'rider');
  assert.equal((await api.assignAdminCustomerToRider('token', 'customer-1', { riderId: 'rider-1', reason: 'Direct assignment', confirmStartedRoute: false })).riderId, 'rider-1');
  assert.equal((await api.createAdminRoute('token', { name: 'South', riderId: 'rider-1' })).name, 'South');
  assert.equal((await api.updateAdminRoute('token', 'route-2', { name: 'South Route' })).name, 'South Route');
  assert.equal((await api.replaceAdminRouteStops('token', 'route-1', { customerIds: ['customer-1'], reason: 'Route assignment', confirmStartedRoute: false })).updated, true);
  assert.equal((await api.listAdminOffers('token'))[0].id, 'offer-1');
  assert.equal((await api.getAdminOfferUsage('token', 'offer-1')).totalDiscountPaise, 500);
  assert.equal((await api.createAdminOffer('token', { name: 'Created', type: 'order_discount', status: 'draft', valueType: 'fixed_paise', value: 250, eligibilityAudience: 'all_customers', startsAt: offer.startsAt, endsAt: offer.endsAt, perCustomerUsageLimit: 3 })).name, 'Created');
  assert.equal((await api.updateAdminOffer('token', 'offer-1', { name: 'Updated' })).name, 'Updated');
  assert.equal((await api.getAdminRewardConfiguration('token')).revision, 4);
  assert.equal((await api.updateAdminRewardConfiguration('token', [{ deliveryCount: 7, rewardType: 'wallet_credit', enabled: true, valuePaise: 800 }, { deliveryCount: 30, rewardType: 'wallet_credit', enabled: false }, { deliveryCount: 90, rewardType: 'wallet_credit', enabled: false }])).revision, 5);
  assert.equal((await api.getAdminBusinessSettings('token')).timezone, 'Asia/Kolkata');
  assert.equal((await api.updateAdminBusinessSettings('token', { subscriptionCutoff: '19:30', riderLockout: '07:00' })).subscriptionCutoff, '19:30');

  assert.deepEqual(calls.map(({ url }) => url), [
    'http://localhost:5000/api/v1/admin/routes', 'http://localhost:5000/api/v1/users',
    'http://localhost:5000/api/v1/admin/users/customer-1/rider',
    'http://localhost:5000/api/v1/admin/routes', 'http://localhost:5000/api/v1/admin/routes/route-2',
    'http://localhost:5000/api/v1/admin/routes/route-1/stops', 'http://localhost:5000/api/v1/admin/offers',
    'http://localhost:5000/api/v1/admin/offers/offer-1/usage', 'http://localhost:5000/api/v1/admin/offers',
    'http://localhost:5000/api/v1/admin/offers/offer-1', 'http://localhost:5000/api/v1/admin/rewards/configuration',
    'http://localhost:5000/api/v1/admin/rewards/configuration', 'http://localhost:5000/api/v1/settings',
    'http://localhost:5000/api/v1/settings',
  ]);
  assert.deepEqual(JSON.parse(calls[2].options.body), { riderId: 'rider-1', reason: 'Direct assignment', confirmStartedRoute: false });
  assert.deepEqual(JSON.parse(calls[3].options.body), { name: 'South', riderId: 'rider-1' });
  assert.deepEqual(JSON.parse(calls[5].options.body), { customerIds: ['customer-1'], reason: 'Route assignment', confirmStartedRoute: false });
  assert.deepEqual(JSON.parse(calls[8].options.body), { name: 'Created', type: 'order_discount', status: 'draft', valueType: 'fixed_paise', value: 250, eligibilityAudience: 'all_customers', startsAt: offer.startsAt, endsAt: offer.endsAt, perCustomerUsageLimit: 3 });
  assert.deepEqual(JSON.parse(calls[13].options.body), { subscriptionCutoff: '19:30', riderLockout: '07:00' });
  for (const call of calls) assert.equal(call.options.headers.get('Authorization'), 'Bearer token');
});

test('new Admin screens expose loading, error, empty and success states and use backend response data', async () => {
  const routes = await readFile(new URL('../../app/admin/routes.tsx', import.meta.url), 'utf8');
  const offers = await readFile(new URL('../../app/admin/offers.tsx', import.meta.url), 'utf8');
  const rewards = await readFile(new URL('../../app/admin/rewards.tsx', import.meta.url), 'utf8');
  const settings = await readFile(new URL('../../app/admin/settings.tsx', import.meta.url), 'utf8');
  const consumerOffers = await readFile(new URL('../../app/consumer/offers-rewards.tsx', import.meta.url), 'utf8');
  for (const source of [routes, offers, rewards, settings]) {
    assert.match(source, /kind="loading"/);
    assert.match(source, /kind="error"/);
    assert.match(source, /kind="success"/);
    assert.match(source, /isUnauthorizedError\(cause\)/);
  }
  assert.match(routes, /No routes/);
  assert.match(routes, /replaceAdminRouteStops/);
  assert.match(routes, /assignAdminCustomerToRider/);
  assert.match(routes, /listAdminRoutes/);
  assert.match(offers, /No offers/);
  assert.match(offers, /getAdminOfferUsage/);
  assert.match(offers, /currentlyAvailable/);
  assert.match(rewards, /wallet_credit/);
  assert.match(rewards, /configuration\.milestones/);
  assert.doesNotMatch(rewards, /add.on/i);
  assert.match(settings, /timezoneLabel/);
  assert.match(settings, /pendingRevision/);
  assert.match(consumerOffers, /Best eligible offer for your next scheduled order/);
  assert.doesNotMatch(consumerOffers, /Selected for the next scheduled order/);
});
