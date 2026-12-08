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

test('business-date validation requires a real explicitly entered calendar date', async () => {
  const source = await readFile(new URL('../consumer/format.ts', import.meta.url), 'utf8');
  const { isValidDate } = await importTypeScriptSource(source);
  assert.equal(isValidDate('2026-12-08'), true);
  assert.equal(isValidDate('2026-02-30'), false);
  assert.equal(isValidDate('08-12-2026'), false);
  assert.equal(isValidDate(''), false);
});

test('Admin API uses the verified endpoints, request bodies and response envelopes', async (t) => {
  const originalBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  const originalFetch = globalThis.fetch;
  process.env.EXPO_PUBLIC_API_BASE_URL = 'http://localhost:5000';
  const calls = [];
  const responseData = [
    { orders: [{ id: 'order-1', status: 'scheduled' }] },
    { _id: 'order-1', status: 'cancelled', cancellationReason: 'Customer request' },
    { reviews: [{ action: { id: 'action-1', orderId: 'order-1', status: 'pending_review' }, order: null }] },
    { actions: [{ id: 'action-1', orderId: 'order-1', status: 'approved', reviewDecision: 'approved' }] },
    { action: { id: 'action-1', orderId: 'order-1', status: 'approved', reviewDecision: 'approved' }, replayed: true },
    { action: { id: 'action-2', orderId: 'order-2', status: 'rejected', reviewDecision: 'rejected' }, replayed: false },
  ];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify({ success: true, data: responseData[calls.length - 1] }), { status: 200 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalBaseUrl === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
    else process.env.EXPO_PUBLIC_API_BASE_URL = originalBaseUrl;
  });

  const clientSource = await readFile(new URL('../../services/api-client.ts', import.meta.url), 'utf8');
  const clientUrl = `data:text/javascript;base64,${Buffer.from(ts.transpileModule(clientSource, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText).toString('base64')}`;
  const apiSource = await readFile(new URL('./api.ts', import.meta.url), 'utf8');
  const executableSource = apiSource.replace("'@/services/api-client'", JSON.stringify(clientUrl));
  const api = await importTypeScriptSource(executableSource);

  assert.deepEqual(await api.listOrdersForDate('admin-token', '2026-12-08'), [{ id: 'order-1', status: 'scheduled' }]);
  assert.equal(await api.cancelOrder('admin-token', 'order/1', 'Customer request'), undefined);
  const pending = await api.listPendingDeliveryReviews('admin-token');
  assert.equal(pending[0].order, null);
  const history = await api.listDeliveryActionHistory('admin-token', 'order/1');
  assert.equal(history[0].reviewDecision, 'approved');
  const replay = await api.reviewDeliveryAction('admin-token', 'order/1', 'approved', 'Evidence reviewed');
  assert.equal(replay.replayed, true);
  const rejected = await api.reviewDeliveryAction('admin-token', 'order-2', 'rejected', 'Evidence insufficient');
  assert.equal(rejected.action.reviewDecision, 'rejected');

  assert.deepEqual(calls.map(({ url }) => url), [
    'http://localhost:5000/admin/orders?deliveryDate=2026-12-08',
    'http://localhost:5000/admin/orders/order%2F1/cancel',
    'http://localhost:5000/admin/delivery-reviews',
    'http://localhost:5000/admin/deliveries/order%2F1/actions',
    'http://localhost:5000/admin/deliveries/order%2F1/review',
    'http://localhost:5000/admin/deliveries/order-2/review',
  ]);
  assert.deepEqual(JSON.parse(calls[1].options.body), { reason: 'Customer request' });
  assert.deepEqual(JSON.parse(calls[4].options.body), { decision: 'approved', reason: 'Evidence reviewed' });
  assert.deepEqual(JSON.parse(calls[5].options.body), { decision: 'rejected', reason: 'Evidence insufficient' });
  assert.equal(calls[4].options.headers.get('Authorization'), 'Bearer admin-token');
});

test('review conflict is surfaced to callers instead of applying an optimistic result', async (t) => {
  const originalBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  const originalFetch = globalThis.fetch;
  process.env.EXPO_PUBLIC_API_BASE_URL = 'http://localhost:5000';
  globalThis.fetch = async () => new Response(JSON.stringify({
    success: false,
    error: { code: 'DELIVERY_REVIEW_CONFLICT', message: 'Delivery review is no longer pending' },
  }), { status: 409 });
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalBaseUrl === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
    else process.env.EXPO_PUBLIC_API_BASE_URL = originalBaseUrl;
  });

  const clientSource = await readFile(new URL('../../services/api-client.ts', import.meta.url), 'utf8');
  const clientUrl = `data:text/javascript;base64,${Buffer.from(ts.transpileModule(clientSource, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText).toString('base64')}`;
  const apiSource = await readFile(new URL('./api.ts', import.meta.url), 'utf8');
  const executableSource = apiSource.replace("'@/services/api-client'", JSON.stringify(clientUrl));
  const api = await importTypeScriptSource(executableSource);

  await assert.rejects(api.reviewDeliveryAction('admin-token', 'order-1', 'rejected', 'Reason'), (error) => {
    assert.equal(error.status, 409);
    assert.equal(error.response.error.code, 'DELIVERY_REVIEW_CONFLICT');
    return true;
  });
});
