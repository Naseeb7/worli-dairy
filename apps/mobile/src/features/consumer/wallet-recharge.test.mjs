import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

import {
  classifyRechargeVerification,
  createCheckoutDisposalGuard,
  createRechargeIdempotencyKey,
  createRechargeSessionGuard,
  describeRechargeStatus,
  getRechargeCreateAttempt,
  getRazorpayUpiHandoffUrl,
  isDefinitiveRechargeValidationError,
  isAllowedRazorpayNavigation,
  isRechargeSettled,
  parseRechargeAmountToPaise,
} from './recharge-workflows.mjs';

test('a disposed consumer session cannot update a later consumer session view', async () => {
  const first = createRechargeSessionGuard('consumer-a:token-a');
  const second = createRechargeSessionGuard('consumer-b:token-b');
  let resolveRequest;
  let updates = 0;
  const previousUserRequest = new Promise((resolve) => { resolveRequest = resolve; }).then(() => {
    if (first.isActive('consumer-a:token-a')) updates += 1;
  });
  first.dispose();
  resolveRequest();
  await previousUserRequest;
  assert.equal(first.isActive('consumer-a:token-a'), false);
  assert.equal(first.isActive('consumer-b:token-b'), false);
  assert.equal(second.isActive('consumer-b:token-b'), true);
  assert.equal(updates, 0);
});

test('wallet UI remounts all state for a new user and guards stale async session work', async () => {
  const source = await readFile(new URL('../../app/consumer/(tabs)/wallet.tsx', import.meta.url), 'utf8');
  assert.match(source, /key=\{`\$\{user\.id\}:\$\{accessToken\}`\}/);
  assert.match(source, /sessionGuard\.dispose\(\)/);
  assert.match(source, /if \(!isCurrentSession\(\)\) return;/);
});

test('late Razorpay script load after checkout disposal cannot initialize checkout', () => {
  const lifecycle = createCheckoutDisposalGuard();
  let openCalls = 0;
  const onload = () => {
    if (lifecycle.isDisposed()) return;
    openCalls += 1;
  };
  lifecycle.dispose();
  onload();
  assert.equal(openCalls, 0);
});

test('native checkout navigation allows only Razorpay checkout origins and inline bootstrap', () => {
  for (const url of [
    'about:blank',
    'https://checkout.razorpay.com/v1/checkout/public',
    'https://api.razorpay.com/v1/checkout/public',
  ]) assert.equal(isAllowedRazorpayNavigation(url), true, url);
  for (const url of [
    'http://checkout.razorpay.com/v1/checkout',
    'https://evil.example/payment',
    'https://sub.checkout.razorpay.com/',
    'upi://pay?pa=merchant',
    'javascript:alert(1)',
    'not a url',
  ]) assert.equal(isAllowedRazorpayNavigation(url), false, url);
});

test('native checkout accepts structurally valid Razorpay UPI handoffs only', () => {
  assert.equal(
    getRazorpayUpiHandoffUrl('upi://pay?pa=worli.dairy%40okaxis&pn=Worli%20Dairy&cu=INR'),
    'upi://pay?pa=worli.dairy%40okaxis&pn=Worli%20Dairy&cu=INR',
  );
  assert.equal(
    getRazorpayUpiHandoffUrl('intent://pay?pa=merchant%40okaxis&cu=INR#Intent;scheme=upi;package=com.phonepe.app;end'),
    'upi://pay?pa=merchant%40okaxis&cu=INR',
  );
  for (const url of [
    'upi://pay?pa=merchant',
    'upi://user@pay?pa=merchant%40okaxis',
    'upi://user:secret@pay?pa=merchant%40okaxis',
    'upi://pay:443?pa=merchant%40okaxis',
    'upi://pay?pa=merchant%40okaxis#fragment',
    'upi://pay?pa=first%40okaxis&pa=second%40okaxis',
    'upi://pay?pa=merchant%40okaxis&cu=INR&cu=INR',
    'upi://evil?pa=merchant%40okaxis',
    'upi://pay?pa=merchant%40okaxis&cu=USD',
    'intent://pay?pa=merchant%40okaxis#Intent;scheme=https;package=com.phonepe.app;end',
    'intent://pay?pa=merchant%40okaxis#Intent;scheme=upi;package=com.attacker.app;end',
    'intent://pay?pa=merchant%40okaxis#Intent;scheme=upi;S.browser_fallback_url=https://evil.example;end',
    'https://evil.example/?redirect=upi://pay?pa=merchant%40okaxis',
    'javascript:alert(1)',
  ]) assert.equal(getRazorpayUpiHandoffUrl(url), null, url);
});

test('unexpected Razorpay new windows are diagnosed and blocked without false payment failure', async () => {
  const source = await readFile(new URL('./razorpay-checkout.tsx', import.meta.url), 'utf8');
  const handler = source.match(/function handleNewWindow\([\s\S]*?\n  }/);
  assert.ok(handler, 'new-window handler should exist');
  assert.match(handler[0], /isAllowedRazorpayNavigation\(targetUrl\)/);
  assert.match(handler[0], /getRazorpayUpiHandoffUrl\(targetUrl\)/);
  assert.match(handler[0], /console\.warn\([^\n]*\{ scheme, hostname \}\)/);
  assert.equal((handler[0].match(/onFailure\(/g) ?? []).length, 1);
  assert.doesNotMatch(handler[0], /Blocked an unexpected new window/);

  const diagnostics = source.match(/function getNavigationLogDetails\([\s\S]*?\n}/);
  assert.ok(diagnostics, 'diagnostic URL parser should exist');
  assert.match(diagnostics[0], /parsedUrl\.protocol/);
  assert.match(diagnostics[0], /parsedUrl\.hostname/);
  assert.doesNotMatch(diagnostics[0], /search|hash|username|password|href/);

  assert.match(source, /checkout\.on\('payment\.failed'/);
  assert.match(handler[0], /Unable to open a UPI payment app/);
});

async function importTypeScriptSource(source) {
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(output).toString('base64')}`);
}

test('amount entry converts rupees to safe integer paise and rejects invalid precision', () => {
  assert.equal(parseRechargeAmountToPaise('1'), 100);
  assert.equal(parseRechargeAmountToPaise('1.2'), 120);
  assert.equal(parseRechargeAmountToPaise('1.05'), 105);
  for (const value of ['', '0', '-1', '1.001', '1e3', '90071992547409.92', 'abc']) {
    assert.equal(parseRechargeAmountToPaise(value), null, value);
  }
});

test('create retry retains the original immutable amount and idempotency key', () => {
  const first = getRechargeCreateAttempt(null, 'consumer-1', 1200, 100, 0.25);
  const retry = getRechargeCreateAttempt(first, 'consumer-1', 9900, 200, 0.75);
  assert.deepEqual(retry, first);
  assert.equal(first.amountPaise, 1200);
  assert.equal(first.idempotencyKey, createRechargeIdempotencyKey('consumer-1', 100, 0.25));
});

test('SQLite recharge intent survives repository recreation with exact idempotency key and checkout result', async () => {
  const rows = new Map();
  const database = {
    async execAsync() {},
    async getFirstAsync(_sql, userId) {
      const payload = rows.get(userId);
      return payload === undefined ? null : { payload };
    },
    async runAsync(sql, userId, payload) {
      if (sql.startsWith('DELETE')) rows.delete(userId);
      else rows.set(userId, payload);
    },
  };
  const source = await readFile(new URL('./recharge-attempt-repository.ts', import.meta.url), 'utf8');
  const { RechargeAttemptRepository } = await importTypeScriptSource(source);
  const original = {
    kind: 'checkout',
    recharge: {
      id: 'recharge-1', amountPaise: 750, currency: 'INR', status: 'awaiting_payment',
      razorpayOrderId: 'order-1', razorpayKeyId: 'rzp_test_public', createdAt: '2026-12-01T00:00:00.000Z',
    },
    result: { razorpay_order_id: 'order-1', razorpay_payment_id: 'pay-1', razorpay_signature: 'sig' },
  };
  const beforeRestart = new RechargeAttemptRepository(database);
  await beforeRestart.initialize();
  await beforeRestart.save('consumer-1', original);
  const afterRestart = new RechargeAttemptRepository(database);
  await afterRestart.initialize();
  assert.deepEqual(await afterRestart.get('consumer-1'), original);
  await afterRestart.clear('consumer-1');
  assert.equal(await afterRestart.get('consumer-1'), null);
});

test('only backend processed plus settled recharge is a confirmed success', () => {
  const settled = { status: 'settled' };
  assert.equal(classifyRechargeVerification({ outcome: 'processed', paymentStatus: 'captured' }, settled), 'settled');
  assert.equal(classifyRechargeVerification({ outcome: 'processed', paymentStatus: 'authorized' }, { status: 'awaiting_payment' }), 'pending');
  assert.equal(classifyRechargeVerification({ outcome: 'ignored' }, settled), 'pending');
  assert.equal(classifyRechargeVerification({ outcome: 'reconciliation_required' }, settled), 'reconciliation_required');
  assert.equal(classifyRechargeVerification({ outcome: 'processed', paymentStatus: 'reconciliation_required' }, { status: 'awaiting_payment' }), 'reconciliation_required');
  assert.equal(isRechargeSettled({ status: 'settled' }), true);
  assert.equal(isRechargeSettled({ status: 'awaiting_payment' }), false);
});

test('recharge history renders every backend status distinctly', () => {
  const expected = {
    order_creation_pending: 'Creating payment order',
    order_creation_unknown: 'Payment order requires reconciliation',
    awaiting_payment: 'Awaiting payment confirmation',
    settled: 'Settled',
    abandoned: 'Abandoned',
  };
  for (const [status, label] of Object.entries(expected)) assert.equal(describeRechargeStatus({ status }), label);
});

test('only backend validation responses are treated as definitive create failures', () => {
  assert.equal(isDefinitiveRechargeValidationError(400), true);
  assert.equal(isDefinitiveRechargeValidationError(422), true);
  assert.equal(isDefinitiveRechargeValidationError(409), false);
  assert.equal(isDefinitiveRechargeValidationError(500), false);
});

test('wallet recharge API uses exact backend endpoints, payloads and authenticated requests', async (t) => {
  const baseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  const originalFetch = globalThis.fetch;
  process.env.EXPO_PUBLIC_API_BASE_URL = 'http://localhost:5000/api/v1';
  const calls = [];
  const responseData = [
    { id: 'recharge-1', amountPaise: 500, currency: 'INR', status: 'awaiting_payment', razorpayOrderId: 'order-1', razorpayKeyId: 'rzp_test_public', createdAt: '2026-12-01T00:00:00.000Z' },
    { recharges: [{ id: 'recharge-1', amountPaise: 500, currency: 'INR', status: 'awaiting_payment', createdAt: '2026-12-01T00:00:00.000Z' }] },
    { id: 'recharge-1', amountPaise: 500, currency: 'INR', status: 'settled', principalAmountPaise: 500, bonusAmountPaise: 100, createdAt: '2026-12-01T00:00:00.000Z' },
    { outcome: 'processed', rechargeId: 'recharge-1', paymentStatus: 'captured' },
    { id: 'recharge-1', amountPaise: 500, currency: 'INR', status: 'awaiting_payment', razorpayOrderId: 'order-1', razorpayKeyId: 'rzp_test_public', createdAt: '2026-12-01T00:00:00.000Z' },
  ];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify({ success: true, data: responseData[calls.length - 1] }), { status: calls.length === 1 ? 201 : 200 });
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

  const input = { amountPaise: 500, idempotencyKey: 'same-key' };
  assert.equal((await api.createWalletRecharge('token', input)).razorpayOrderId, 'order-1');
  assert.deepEqual(await api.listWalletRecharges('token'), [responseData[1].recharges[0]]);
  assert.equal((await api.getWalletRecharge('token', 'recharge/1')).status, 'settled');
  assert.equal((await api.verifyWalletRecharge('token', 'recharge/1', {
    razorpay_order_id: 'order-1', razorpay_payment_id: 'pay-1', razorpay_signature: 'a'.repeat(64),
  })).paymentStatus, 'captured');
  await api.createWalletRecharge('token', input);

  assert.deepEqual(calls.map(({ url }) => url), [
    'http://localhost:5000/api/v1/wallet/recharges',
    'http://localhost:5000/api/v1/wallet/recharges',
    'http://localhost:5000/api/v1/wallet/recharges/recharge%2F1',
    'http://localhost:5000/api/v1/wallet/recharges/recharge%2F1/verify',
    'http://localhost:5000/api/v1/wallet/recharges',
  ]);
  assert.deepEqual(JSON.parse(calls[0].options.body), input);
  assert.deepEqual(JSON.parse(calls[3].options.body), {
    razorpay_order_id: 'order-1', razorpay_payment_id: 'pay-1', razorpay_signature: 'a'.repeat(64),
  });
  assert.deepEqual(JSON.parse(calls[4].options.body), input);
  assert.equal(calls[0].options.headers.get('Authorization'), 'Bearer token');
});

test('reconciliation-required verification response is surfaced without optimistic settlement', async (t) => {
  const baseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  const originalFetch = globalThis.fetch;
  process.env.EXPO_PUBLIC_API_BASE_URL = 'http://localhost:5000/api/v1';
  globalThis.fetch = async () => new Response(JSON.stringify({ success: true, data: {
    outcome: 'reconciliation_required', paymentStatus: 'reconciliation_required', rechargeId: 'recharge-1',
  } }), { status: 200 });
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
  const result = await api.verifyWalletRecharge('token', 'recharge-1', {
    razorpay_order_id: 'order-1', razorpay_payment_id: 'pay-1', razorpay_signature: 'b'.repeat(64),
  });
  assert.equal(classifyRechargeVerification(result, { status: 'awaiting_payment' }), 'reconciliation_required');
});
