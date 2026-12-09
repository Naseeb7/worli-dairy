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

test('consumer API requests eligible order and amount-specific recharge previews plus reward summary', async (t) => {
  const baseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  const originalFetch = globalThis.fetch;
  process.env.EXPO_PUBLIC_API_BASE_URL = 'http://localhost:5000/api/v1';
  const calls = [];
  const payloads = [
    { offers: [{ id: 'offer-order', name: 'Order saving', type: 'order_discount', valueType: 'fixed_paise', value: 500, eligibilityAudience: 'all_customers', startsAt: '2026-01-01T00:00:00.000Z', endsAt: '2026-12-31T00:00:00.000Z', estimatedSavingsPaise: 500, selectedForTransaction: true }] },
    { offers: [{ id: 'offer-recharge', name: 'Recharge bonus', type: 'recharge_bonus', valueType: 'percentage', value: 10, eligibilityAudience: 'all_customers', startsAt: '2026-01-01T00:00:00.000Z', endsAt: '2026-12-31T00:00:00.000Z', estimatedSavingsPaise: 1000, selectedForTransaction: true }] },
    { currentStreak: 8, lastSuccessfulDeliveryDate: '2026-12-08', lastProcessedScheduledDeliveryDate: '2026-12-08', nextMilestoneDays: 30, progressToNextMilestone: 8, awardedRewards: [{ milestoneDays: 7, deliveryDate: '2026-12-07', rewardType: 'wallet_credit', rewardValuePaise: 700, awardedAt: '2026-12-07T04:00:00.000Z' }] },
  ];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify({ success: true, data: payloads[calls.length - 1] }), { status: 200 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (baseUrl === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
    else process.env.EXPO_PUBLIC_API_BASE_URL = baseUrl;
  });

  const clientSource = await readFile(new URL('../../services/api-client.ts', import.meta.url), 'utf8');
  const clientUrl = `data:text/javascript;base64,${Buffer.from(ts.transpileModule(clientSource, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText).toString('base64')}`;
  const apiSource = await readFile(new URL('./api.ts', import.meta.url), 'utf8');
  const api = await importTypeScriptSource(apiSource.replace("'@/services/api-client'", JSON.stringify(clientUrl)));

  assert.equal((await api.listConsumerEligibleOffers('token', 'order'))[0].estimatedSavingsPaise, 500);
  assert.equal((await api.listConsumerEligibleOffers('token', 'recharge', 10000))[0].estimatedSavingsPaise, 1000);
  const rewards = await api.getConsumerRewardSummary('token');
  assert.equal(rewards.currentStreak, 8);
  assert.equal(rewards.nextMilestoneDays, 30);
  assert.equal(rewards.awardedRewards[0].rewardValuePaise, 700);
  assert.deepEqual(calls.map(({ url }) => url), [
    'http://localhost:5000/api/v1/offers/eligible?transactionType=order',
    'http://localhost:5000/api/v1/offers/eligible?transactionType=recharge&transactionAmountPaise=10000',
    'http://localhost:5000/api/v1/rewards/me',
  ]);
  for (const call of calls) assert.equal(call.options.headers.get('Authorization'), 'Bearer token');
});

test('offers and rewards screen renders API-backed populated, empty, loading and error states', async () => {
  const screen = await readFile(new URL('../../app/consumer/offers-rewards.tsx', import.meta.url), 'utf8');
  const wallet = await readFile(new URL('../../app/consumer/(tabs)/wallet.tsx', import.meta.url), 'utf8');
  assert.match(screen, /Loading offers and rewards/);
  assert.match(screen, /Offers and rewards could not load/);
  assert.match(screen, /No eligible order offers/);
  assert.match(screen, /No rewards earned yet/);
  assert.match(screen, /offer\.estimatedSavingsPaise/);
  assert.match(screen, /rewards\.currentStreak/);
  assert.match(screen, /rewards\.nextMilestoneDays/);
  assert.match(screen, /rewards\.awardedRewards\.map/);
  assert.match(screen, /getConsumerRewardSummary\(accessToken\)/);
  assert.match(screen, /listConsumerEligibleOffers\(accessToken, 'order'\)/);
  assert.match(wallet, /listConsumerEligibleOffers\(accessToken, 'recharge', amountPaise\)/);
  assert.match(wallet, /Estimated recharge bonus: \{formatRupees\(offer\.estimatedSavingsPaise\)\}/);
  assert.match(wallet, /setRechargeOffers\(null\)/);
});

test('consumer home preserves core data when rewards fail and renders successful streak values', async () => {
  const home = await readFile(new URL('../../app/consumer/(tabs)/index.tsx', import.meta.url), 'utf8');
  assert.match(home, /getConsumerRewardSummary\(accessToken\)/);
  assert.match(home, /Promise\.allSettled\(/);
  assert.match(home, /walletResult\.status === 'rejected'/);
  assert.match(home, /subscriptionsResult\.status === 'rejected'/);
  assert.match(home, /productsResult\.status === 'rejected'/);
  assert.match(home, /rewards: rewardsResult\.status === 'fulfilled' \? rewardsResult\.value : null/);
  assert.match(home, /data\.rewards\.currentStreak/);
  assert.match(home, /No successful delivery days in your current streak yet\./);
  assert.match(home, /Current consecutive successful delivery days/);
  assert.match(home, /Streak temporarily unavailable\./);
  assert.match(home, /Loading your home/);
  assert.match(home, /Home could not load/);
  assert.match(home, /No overview available/);
});
