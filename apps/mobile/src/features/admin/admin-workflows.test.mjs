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

test('Admin FA-3 APIs use existing routes, contracts, bodies and response envelopes', async (t) => {
  const originalBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  const originalFetch = globalThis.fetch;
  process.env.EXPO_PUBLIC_API_BASE_URL = 'http://localhost:5000';
  const calls = [];
  const activeProduct = { _id: 'product-1', name: 'Milk', description: '', pricePaise: 10000, quantity: 1, unit: 'L', isActive: true };
  const inactiveProduct = { ...activeProduct, isActive: false, pricePaise: 10500 };
  const reactivatedProduct = { ...inactiveProduct, isActive: true };
  const responseData = [
    { deliveryDate: '2026-12-10', locked: false, generationStatus: 'not_started', ready: false, products: [], skipped: { subscriptions: 0, addOns: 0 } },
    { customers: [{ id: 'customer-1', name: 'Sam', phone: '1234567890', isActive: true, createdAt: '2026-01-01T00:00:00.000Z' }] },
    { id: 'customer-1', name: 'Sam', phone: '1234567890', isActive: true, createdAt: '2026-01-01T00:00:00.000Z', walletBalancePaise: 25000, subscriptions: [] },
    { id: 'rider-1', name: 'Rider One', phone: '1234567890', role: 'rider', isActive: true, createdAt: '2026-01-02T00:00:00.000Z' },
    { deliveryDate: '2026-12-09', updatedAt: '2026-12-09T05:00:00.000Z', routes: [{ routeId: 'route-1', routeName: 'North', riderId: 'rider-1', riderName: 'Rider One', delivered: 2, pending: 3, notDelivered: 1 }] },
    [activeProduct, inactiveProduct],
    { ...activeProduct, _id: 'product-2', name: 'Curd' },
    inactiveProduct,
    reactivatedProduct,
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
  const api = await importTypeScriptSource(apiSource.replace("'@/services/api-client'", JSON.stringify(clientUrl)));

  assert.equal((await api.getTomorrowDemand('admin-token')).ready, false);
  assert.equal((await api.listAdminCustomers('admin-token'))[0].id, 'customer-1');
  assert.equal((await api.getAdminCustomer('admin-token', 'customer-1')).walletBalancePaise, 25000);
  assert.equal((await api.createAdminRider('admin-token', { name: 'Rider One', phone: '1234567890' })).role, 'rider');
  assert.equal((await api.getRouteDeliveryStatus('admin-token')).routes[0].pending, 3);
  assert.deepEqual(await api.listAdminProducts('admin-token'), [activeProduct, inactiveProduct]);
  assert.equal((await api.createAdminProduct('admin-token', { name: 'Curd', description: '', pricePaise: 10000, quantity: 1, unit: 'L', isActive: true })).name, 'Curd');
  assert.equal((await api.updateAdminProduct('admin-token', 'product-1', { pricePaise: 10500, isActive: false })).isActive, false);
  assert.equal((await api.updateAdminProduct('admin-token', 'product-1', { isActive: true })).isActive, true);

  assert.deepEqual(calls.map(({ url }) => url), [
    'http://localhost:5000/admin/demand/tomorrow',
    'http://localhost:5000/admin/customers',
    'http://localhost:5000/admin/customers/customer-1',
    'http://localhost:5000/admin/riders',
    'http://localhost:5000/admin/routes/delivery-status',
    'http://localhost:5000/admin/products',
    'http://localhost:5000/products',
    'http://localhost:5000/products/product-1',
    'http://localhost:5000/products/product-1',
  ]);
  assert.deepEqual(JSON.parse(calls[3].options.body), { name: 'Rider One', phone: '1234567890' });
  assert.deepEqual(JSON.parse(calls[6].options.body), { name: 'Curd', description: '', pricePaise: 10000, quantity: 1, unit: 'L', isActive: true });
  assert.deepEqual(JSON.parse(calls[7].options.body), { pricePaise: 10500, isActive: false });
  assert.deepEqual(JSON.parse(calls[8].options.body), { isActive: true });
  for (const call of calls) assert.equal(call.options.headers.get('Authorization'), 'Bearer admin-token');
});

test('FA-3 Admin screens expose backend-driven loading, empty, error and incomplete-data states', async () => {
  const demand = await readFile(new URL('../../app/admin/demand.tsx', import.meta.url), 'utf8');
  const customers = await readFile(new URL('../../app/admin/customers.tsx', import.meta.url), 'utf8');
  const customer = await readFile(new URL('../../app/admin/customer/[id].tsx', import.meta.url), 'utf8');
  const riders = await readFile(new URL('../../app/admin/riders.tsx', import.meta.url), 'utf8');
  const routes = await readFile(new URL('../../app/admin/routes-status.tsx', import.meta.url), 'utf8');
  const catalog = await readFile(new URL('../../app/admin/catalog.tsx', import.meta.url), 'utf8');
  for (const source of [demand, customers, customer, riders, routes, catalog]) {
    assert.match(source, /isUnauthorizedError\(cause\)/);
    assert.match(source, /StatePanel kind="error"/);
  }
  assert.match(demand, /!demand\.ready/);
  assert.match(demand, /demand\.skipped\.subscriptions/);
  assert.match(customers, /No customers/);
  assert.match(customer, /walletBalancePaise/);
  assert.match(customer, /subscriptions\.map/);
  assert.match(riders, /USER_PHONE_EXISTS/);
  assert.match(riders, /10 to 15 digits/);
  assert.match(routes, /status\.deliveryDate/);
  assert.match(routes, /route\.delivered/);
  assert.match(routes, /RefreshControl/);
  assert.match(catalog, /PRODUCT_EXISTS/);
  assert.match(catalog, /formVisible \? <View style=\{\[styles\.formCard/);
  assert.match(catalog, /<NotificationViewport \/>/);
  assert.match(catalog, /selected \? <View style=\{\[styles\.statusControl/);
  assert.match(catalog, /listAdminProducts\(accessToken\)/);
  assert.match(catalog, /PRODUCT_EXISTS/);
  assert.match(catalog, /setIsActive=|onValueChange=\{setIsActive\}/);
});

test('Admin catalogue exposes the same modal for Add/Edit and keeps inactive products in the list', async () => {
  const catalog = await readFile(new URL('../../app/admin/catalog.tsx', import.meta.url), 'utf8');
  assert.match(catalog, /function resetForm\(open = false\)/);
  assert.match(catalog, /setFormVisible\(true\)/);
  assert.match(catalog, /Edit product: \$\{selected\.name\}/);
  assert.match(catalog, /title="Add product"/);
  assert.match(catalog, /title="Cancel"/);
  assert.match(catalog, /return \[\.\.\.remaining, saved\]/);
  assert.match(catalog, /selected\s*\?\s*await updateAdminProduct\(accessToken, selected\._id, input\)/);
  assert.match(catalog, /showNotification\(\{ kind: 'success'/);
  assert.doesNotMatch(catalog, /lastSaved/);
  const submitHandler = catalog.slice(catalog.indexOf('async function submit()'));
  const failureHandler = submitHandler.match(/\} catch \(cause\) \{[\s\S]*?\n    \} finally/);
  assert.ok(failureHandler);
  assert.doesNotMatch(failureHandler[0], /showNotification\(\{ kind: 'success'/);
  assert.match(failureHandler[0], /A product with this name already exists\./);
});

test('Admin product catalogue is a Stack screen outside the visible tab navigator', async () => {
  const layout = await readFile(new URL('../../app/admin/_layout.tsx', import.meta.url), 'utf8');
  const tabs = await readFile(new URL('../../app/admin/(tabs)/_layout.tsx', import.meta.url), 'utf8');
  const home = await readFile(new URL('../../app/admin/(tabs)/index.tsx', import.meta.url), 'utf8');
  const catalogue = await readFile(new URL('../../app/admin/catalog.tsx', import.meta.url), 'utf8');
  assert.match(layout, /<Stack\.Screen name="\(tabs\)"/);
  assert.doesNotMatch(tabs, /href:\s*null/);
  assert.match(tabs, /Tabs\.Screen name="index"/);
  assert.match(home, /router\.push\('\/admin\/catalog'\)/);
  assert.match(catalogue, /Product catalogue/);
});

test('Admin Home loads once on entry without focus refresh and keeps pull-to-refresh', async () => {
  const home = await readFile(new URL('../../app/admin/(tabs)/index.tsx', import.meta.url), 'utf8');
  assert.match(home, /useEffect\(\(\) => \{ void load\(\); \}, \[load\]\)/);
  assert.doesNotMatch(home, /useFocusEffect|setInterval|setTimeout/);
  assert.match(home, /RefreshControl refreshing=\{refreshing\} onRefresh=\{\(\) => void load\(true\)\}/);
});

test('rider creation surfaces the backend duplicate-phone conflict', async (t) => {
  const originalBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  const originalFetch = globalThis.fetch;
  process.env.EXPO_PUBLIC_API_BASE_URL = 'http://localhost:5000';
  globalThis.fetch = async () => new Response(JSON.stringify({
    success: false,
    error: { code: 'USER_PHONE_EXISTS', message: 'A user with this phone number already exists' },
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
  const api = await importTypeScriptSource(apiSource.replace("'@/services/api-client'", JSON.stringify(clientUrl)));
  await assert.rejects(api.createAdminRider('admin-token', { name: 'Rider One', phone: '1234567890' }), (error) => {
    assert.equal(error.status, 409);
    assert.equal(error.response.error.code, 'USER_PHONE_EXISTS');
    return true;
  });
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
