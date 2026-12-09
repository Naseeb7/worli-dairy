import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

import { getAddOnSubmission } from './add-on-workflows.mjs';

async function importTypeScriptSource(source) {
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(output).toString('base64')}`);
}

test('consumer API uses the backend add-on, calendar and delivery-instructions contracts', async (t) => {
  const baseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  const originalFetch = globalThis.fetch;
  process.env.EXPO_PUBLIC_API_BASE_URL = 'http://localhost:5000/api/v1';
  const calls = [];
  const payloads = [
    { id: 'addon-1', productId: 'product-1', productName: 'Milk', quantity: 2, deliveryDate: '2026-12-10', status: 'pending', replayed: true },
    { entries: [{ deliveryDate: '2026-12-10', status: 'delivered', items: [{ productId: 'product-1', productName: 'Milk', quantity: 2, unit: 'L' }], reason: undefined }] },
    { address: '12 Dairy Lane', deliveryInstructions: 'Leave at side gate' },
    {},
    { deliveryInstructions: 'Leave at side gate' },
    { deliveryInstructions: 'Use the side gate' },
    {},
  ];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify({ success: true, data: payloads[calls.length - 1] }), {
      status: 200,
    });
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

  const input = { productId: 'product-1', quantity: 2, idempotencyKey: 'consumer-1:stable-key' };
  const replay = await api.createConsumerAddOn('token', input);
  assert.equal(replay.replayed, true);
  assert.equal(replay.deliveryDate, '2026-12-10');
  assert.equal((await api.listConsumerDeliveryCalendar('token', '2026-12-01', '2026-12-31'))[0].status, 'delivered');
  assert.deepEqual(await api.getConsumerDeliveryInstructions('token'), { address: '12 Dairy Lane', deliveryInstructions: 'Leave at side gate' });
  assert.deepEqual(await api.getConsumerDeliveryInstructions('token'), {});
  assert.equal((await api.updateConsumerDeliveryInstructions('token', 'Leave at side gate')).deliveryInstructions, 'Leave at side gate');
  assert.equal((await api.updateConsumerDeliveryInstructions('token', 'Use the side gate')).deliveryInstructions, 'Use the side gate');
  assert.deepEqual(await api.updateConsumerDeliveryInstructions('token', null), {});

  assert.deepEqual(calls.map(({ url }) => url), [
    'http://localhost:5000/api/v1/add-ons',
    'http://localhost:5000/api/v1/deliveries/calendar?from=2026-12-01&to=2026-12-31',
    'http://localhost:5000/api/v1/users/me/delivery-instructions',
    'http://localhost:5000/api/v1/users/me/delivery-instructions',
    'http://localhost:5000/api/v1/users/me/delivery-instructions',
    'http://localhost:5000/api/v1/users/me/delivery-instructions',
    'http://localhost:5000/api/v1/users/me/delivery-instructions',
  ]);
  assert.deepEqual(JSON.parse(calls[0].options.body), input);
  assert.deepEqual(JSON.parse(calls[4].options.body), { deliveryInstructions: 'Leave at side gate' });
  assert.deepEqual(JSON.parse(calls[5].options.body), { deliveryInstructions: 'Use the side gate' });
  assert.deepEqual(JSON.parse(calls[6].options.body), { deliveryInstructions: null });
  for (const call of calls) assert.equal(call.options.headers.get('Authorization'), 'Bearer token');
});

test('delivery-instructions read reports unauthorized and server API errors', async (t) => {
  const baseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  const originalFetch = globalThis.fetch;
  process.env.EXPO_PUBLIC_API_BASE_URL = 'http://localhost:5000/api/v1';
  const responses = [
    new Response(JSON.stringify({ success: false, error: { code: 'SESSION_INVALIDATED', message: 'Session expired' } }), { status: 401 }),
    new Response('backend unavailable', { status: 503 }),
  ];
  globalThis.fetch = async () => responses.shift();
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
  await assert.rejects(api.getConsumerDeliveryInstructions('token'), (error) => error.status === 401 && error.message.includes('Session expired'));
  await assert.rejects(api.getConsumerDeliveryInstructions('token'), (error) => error.status === 503 && error.message.includes('503'));
});

test('persisted add-on retries keep their original payload when the product is absent from active catalogue', () => {
  const attempt = { productId: 'product-deactivated', quantity: 3, idempotencyKey: 'consumer-1:original-key' };
  const activeProducts = [{ _id: 'other-product', isActive: true }];
  assert.equal(activeProducts.some((product) => product._id === attempt.productId), false);
  let createdKey = false;
  const request = getAddOnSubmission(attempt, 'other-product', 1, () => {
    createdKey = true;
    return 'new-key';
  });
  assert.strictEqual(request, attempt);
  assert.deepEqual(request, { productId: 'product-deactivated', quantity: 3, idempotencyKey: 'consumer-1:original-key' });
  assert.equal(createdKey, false);
});

test('add-on attempt repository preserves the immutable request and replay result across restart', async () => {
  const rows = new Map();
  const database = {
    async execAsync() {},
    async getFirstAsync(_sql, userId) {
      const payload = rows.get(userId);
      return payload === undefined ? null : { payload };
    },
    async runAsync(_sql, userId, payload) { rows.set(userId, payload); },
  };
  const source = await readFile(new URL('./add-on-attempt-repository.ts', import.meta.url), 'utf8');
  const { AddOnAttemptRepository } = await importTypeScriptSource(source);
  const attempt = { productId: 'product-1', quantity: 2, idempotencyKey: 'consumer-1:key' };
  const replay = { id: 'addon-1', productId: 'product-1', productName: 'Milk', quantity: 2, deliveryDate: '2026-12-10', status: 'pending', replayed: true };
  const firstInstance = new AddOnAttemptRepository(database);
  await firstInstance.initialize();
  await firstInstance.save('consumer-1', { attempt, lastResult: replay });
  const afterRestart = new AddOnAttemptRepository(database);
  await afterRestart.initialize();
  assert.deepEqual(await afterRestart.get('consumer-1'), { attempt, lastResult: replay });
  assert.deepEqual(await afterRestart.get('consumer-2'), {});
});

test('consumer screens expose retry, explicit calendar range and server-confirmed instruction states', async () => {
  const addOn = await readFile(new URL('../../app/consumer/add-on.tsx', import.meta.url), 'utf8');
  const calendar = await readFile(new URL('../../app/consumer/delivery-calendar.tsx', import.meta.url), 'utf8');
  const instructions = await readFile(new URL('../../app/consumer/delivery-instructions.tsx', import.meta.url), 'utf8');
  assert.match(addOn, /Retry same request/);
  assert.match(addOn, /if \(!attempt && !products\.some/);
  assert.match(addOn, /Existing request retry/);
  assert.match(addOn, /no longer in the active catalogue/);
  assert.match(addOn, /created\.replayed/);
  assert.match(addOn, /Delivery date: \{result\.deliveryDate\}/);
  assert.match(addOn, /Add-on form could not load/);
  assert.match(addOn, /Try again/);
  assert.match(calendar, /isValidDate\(from\).*isValidDate\(to\).*from > to/s);
  assert.match(calendar, /No delivery entries/);
  assert.match(instructions, /Loading delivery instructions/);
  assert.match(instructions, /getConsumerDeliveryInstructions\(accessToken\)/);
  assert.match(instructions, /Delivery address: \{address\}/);
  assert.match(instructions, /No instructions saved/);
  assert.match(instructions, /Clear saved instructions/);
  assert.match(instructions, /Currently saved instructions/);
  assert.match(instructions, /setSavedValue\(confirmed\)/);
  assert.match(instructions, /setDraft\(confirmed \?\? ''\)/);
  assert.match(instructions, /isUnauthorizedError\(cause\)/);
  assert.match(instructions, /Instructions could not load/);
});

test('catalogue actions target Stack screens and retain the selected product ID', async () => {
  const layout = await readFile(new URL('../../app/consumer/_layout.tsx', import.meta.url), 'utf8');
  const tabs = await readFile(new URL('../../app/consumer/(tabs)/_layout.tsx', import.meta.url), 'utf8');
  const catalogue = await readFile(new URL('../../app/consumer/(tabs)/catalog.tsx', import.meta.url), 'utf8');
  const createSubscription = await readFile(new URL('../../app/consumer/create-subscription.tsx', import.meta.url), 'utf8');
  const addOn = await readFile(new URL('../../app/consumer/add-on.tsx', import.meta.url), 'utf8');

  assert.match(layout, /<Stack\.Screen name="\(tabs\)"/);
  assert.doesNotMatch(tabs, /href:\s*null/);
  assert.match(catalogue, /pathname: '\/consumer\/create-subscription', params: \{ productId: product\._id \}/);
  assert.match(catalogue, /pathname: '\/consumer\/add-on', params: \{ productId: product\._id \}/);
  assert.match(createSubscription, /useLocalSearchParams/);
  assert.match(createSubscription, /params\.productId/);
  assert.match(addOn, /useLocalSearchParams/);
  assert.match(addOn, /initialProductId=\{params\.productId\}/);
});

test('consumer catalogue supports pull-to-refresh with loading and error feedback', async () => {
  const catalogue = await readFile(new URL('../../app/consumer/(tabs)/catalog.tsx', import.meta.url), 'utf8');
  assert.match(catalogue, /RefreshControl refreshing=\{refreshing\} onRefresh=\{\(\) => void load\(true\)\}/);
  assert.match(catalogue, /setProducts\(await listProducts\(\)\)/);
  assert.match(catalogue, /Loading catalogue/);
  assert.match(catalogue, /Catalogue could not load/);
  assert.match(catalogue, /No products available/);
});
