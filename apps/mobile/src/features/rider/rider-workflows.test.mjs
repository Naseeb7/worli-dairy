import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import ts from 'typescript';

async function importTypeScript(relativePath) {
  const source = await readFile(new URL(relativePath, import.meta.url), 'utf8');
  return importTypeScriptSource(source);
}

function importTypeScriptSource(source) {
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(output).toString('base64')}`);
}

function openQueueDatabase(file) {
  const database = new DatabaseSync(file);
  return {
    database,
    adapter: {
      execAsync: async (sql) => database.exec(sql),
      runAsync: async (sql, ...params) => database.prepare(sql).run(...params),
      getFirstAsync: async (sql, ...params) => database.prepare(sql).get(...params),
      getAllAsync: async (sql, ...params) => database.prepare(sql).all(...params),
    },
  };
}

function createTempDb(t) {
  const directory = mkdtempSync(join(tmpdir(), 'worli-rider-'));
  const file = join(directory, 'queue.db');
  return { file, cleanup: () => rmSync(directory, { recursive: true, force: true }) };
}

const deliveredRequest = (key = 'key-one') => ({
  idempotencyKey: key,
  outcome: 'delivered',
  deviceTimestamp: '2026-12-08T05:30:00.000Z',
  gps: { latitude: 19.076, longitude: 72.8777, accuracyMeters: 8 },
});

function result(status = 'accepted', outcome = 'delivered', replayed = false) {
  return { replayed, action: {
    id: 'action-1', orderId: 'order-1', source: 'rider', riderId: 'rider-1', outcome,
    ...(outcome === 'delivered' ? {
      deviceTimestamp: '2026-12-08T05:30:00.000Z',
      gps: { latitude: 19.076, longitude: 72.8777, accuracyMeters: 8 },
    } : {}),
    status, serverReceivedAt: '2026-12-08T05:31:00.000Z',
  } };
}

function httpError(status, code, message = 'request failed') {
  const error = new Error(message);
  error.status = status;
  error.response = { error: { code, message } };
  return error;
}

function stop(status = 'open') {
  return { orderId: 'order-1', deliveryStatus: status };
}

test('SQLite queue survives restart with exact request and idempotency key', async (t) => {
  const { RiderActionQueueRepository } = await importTypeScript('./action-queue.ts');
  const temp = createTempDb(t);
  const file = temp.file;
  let db = openQueueDatabase(file);
  let repository = new RiderActionQueueRepository(db.adapter);
  await repository.initialize();
  const request = deliveredRequest();
  const original = JSON.stringify(request);
  await repository.enqueue('rider-1', 'order-1', request, '2026-12-08T05:30:00.000Z');
  db.database.close();

  db = openQueueDatabase(file);
  repository = new RiderActionQueueRepository(db.adapter);
  await repository.initialize();
  const [persisted] = await repository.listForRider('rider-1');
  assert.equal(JSON.stringify(persisted.request), original);
  assert.equal(persisted.idempotencyKey, 'key-one');
  assert.equal(persisted.state, 'queued');
  db.database.close();
  temp.cleanup();
});

test('one unresolved action per order prevents duplicate actions', async (t) => {
  const { RiderActionQueueRepository, DuplicateRiderActionError } = await importTypeScript('./action-queue.ts');
  const temp = createTempDb(t);
  const db = openQueueDatabase(temp.file);
  t.after(() => { db.database.close(); temp.cleanup(); });
  const repository = new RiderActionQueueRepository(db.adapter);
  await repository.initialize();
  await repository.enqueue('rider-1', 'order-1', deliveredRequest());
  await assert.rejects(repository.enqueue('rider-1', 'order-1', deliveredRequest('another')), DuplicateRiderActionError);
});

test('retry uses the persisted request and key; acknowledgement is never resent', async (t) => {
  const { RiderActionQueueRepository } = await importTypeScript('./action-queue.ts');
  const { synchronizeRiderActions } = await importTypeScript('./queue-sync.ts');
  const temp = createTempDb(t);
  const db = openQueueDatabase(temp.file);
  t.after(() => { db.database.close(); temp.cleanup(); });
  const repository = new RiderActionQueueRepository(db.adapter);
  await repository.initialize();
  const request = deliveredRequest();
  await repository.enqueue('rider-1', 'order-1', request);
  const seen = [];
  const first = await synchronizeRiderActions(repository, 'rider-1', async (_orderId, payload) => {
    seen.push(payload);
    throw new Error('network offline');
  });
  assert.equal(first.retryPending, true);
  assert.deepEqual(seen, [request]);
  const second = await synchronizeRiderActions(repository, 'rider-1', async (_orderId, payload) => {
    seen.push(payload);
    return result('pending_review'); // HTTP 202 is parsed by API as a normal acknowledgement.
  });
  assert.equal(second.acknowledged, 1);
  assert.equal((await repository.listForRider('rider-1'))[0].state, 'acknowledged');
  const third = await synchronizeRiderActions(repository, 'rider-1', async () => { throw new Error('must not send'); });
  assert.equal(third.acknowledged, 0);
  assert.deepEqual(seen, [request, request]);
});

test('overlapping sync requests share one in-flight submission', async (t) => {
  const { RiderActionQueueRepository } = await importTypeScript('./action-queue.ts');
  const { synchronizeRiderActions } = await importTypeScript('./queue-sync.ts');
  const temp = createTempDb(t);
  const db = openQueueDatabase(temp.file);
  t.after(() => { db.database.close(); temp.cleanup(); });
  const repository = new RiderActionQueueRepository(db.adapter);
  await repository.initialize();
  await repository.enqueue('rider-overlap', 'order-1', deliveredRequest());
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  let sends = 0;
  const send = async () => { sends += 1; await waiting; return result(); };
  const first = synchronizeRiderActions(repository, 'rider-overlap', send);
  const second = synchronizeRiderActions(repository, 'rider-overlap', send);
  release();
  await Promise.all([first, second]);
  assert.equal(sends, 1);
});

test('409 delivery conflict reconciles first and retries idempotently when the backend still reports open', async (t) => {
  const { RiderActionQueueRepository } = await importTypeScript('./action-queue.ts');
  const { synchronizeRiderActions } = await importTypeScript('./queue-sync.ts');
  const temp = createTempDb(t);
  const db = openQueueDatabase(temp.file);
  t.after(() => { db.database.close(); temp.cleanup(); });
  const repository = new RiderActionQueueRepository(db.adapter);
  await repository.initialize();
  const request = deliveredRequest('stable-conflict-key');
  await repository.enqueue('rider-1', 'order-1', request);
  const sequence = [];
  let sends = 0;
  const synced = await synchronizeRiderActions(
    repository,
    'rider-1',
    async (_orderId, payload) => {
      sequence.push(`send:${JSON.stringify(payload)}`);
      sends += 1;
      if (sends === 1) throw httpError(409, 'DELIVERY_ACTION_CONFLICT');
      return result();
    },
    async () => { sequence.push('fetch-today'); return [stop('open')]; },
  );
  assert.equal(synced.acknowledged, 1);
  assert.equal(sends, 2);
  assert.equal(sequence[1], 'fetch-today');
  assert.equal(sequence[2], `send:${JSON.stringify(request)}`);
});

test('matching terminal stop status is never treated as success without an action result', async (t) => {
  const { RiderActionQueueRepository } = await importTypeScript('./action-queue.ts');
  const temp = createTempDb(t);
  const db = openQueueDatabase(temp.file);
  t.after(() => { db.database.close(); temp.cleanup(); });
  const repository = new RiderActionQueueRepository(db.adapter);
  await repository.initialize();
  await repository.enqueue('rider-1', 'order-1', deliveredRequest());
  await repository.markNeedsAttention('order-1', 'conflict', 'DELIVERY_ACTION_CONFLICT');
  await repository.reconcile('rider-1', [stop('delivered')], { requeueConflictedStops: false });
  const [entry] = await repository.listForRider('rider-1');
  assert.equal(entry.state, 'needs_attention');
  assert.match(entry.lastError, /does not identify this action/);
});

test('needs-attention recovery fetches state first and retries exact payload/key to obtain authoritative replay', async (t) => {
  const { RiderActionQueueRepository } = await importTypeScript('./action-queue.ts');
  const { synchronizeRiderActions } = await importTypeScript('./queue-sync.ts');
  const temp = createTempDb(t);
  const db = openQueueDatabase(temp.file);
  t.after(() => { db.database.close(); temp.cleanup(); });
  const repository = new RiderActionQueueRepository(db.adapter);
  await repository.initialize();
  const request = deliveredRequest('recovery-stable-key');
  await repository.enqueue('rider-1', 'order-1', request);
  await repository.markNeedsAttention('order-1', 'delivery conflict', 'DELIVERY_ACTION_CONFLICT');
  const sequence = [];
  const recovered = await synchronizeRiderActions(
    repository,
    'rider-1',
    async (_orderId, payload) => { sequence.push(JSON.stringify(payload)); return result('accepted', 'delivered', true); },
    async () => { sequence.push('fetch-today'); return [stop('delivered')]; },
    true,
  );
  assert.equal(recovered.acknowledged, 1);
  assert.deepEqual(sequence, ['fetch-today', JSON.stringify(request)]);
  await repository.reconcile('rider-1', [stop('delivered')]);
  assert.equal((await repository.listForRider('rider-1')).length, 0);
});

test('409 with an unrelated matching terminal state is not accepted without idempotent server replay', async (t) => {
  const { RiderActionQueueRepository } = await importTypeScript('./action-queue.ts');
  const { synchronizeRiderActions } = await importTypeScript('./queue-sync.ts');
  const temp = createTempDb(t);
  const db = openQueueDatabase(temp.file);
  t.after(() => { db.database.close(); temp.cleanup(); });
  const repository = new RiderActionQueueRepository(db.adapter);
  await repository.initialize();
  const request = deliveredRequest('same-key-after-conflict');
  await repository.enqueue('rider-1', 'order-1', request);
  let sends = 0;
  const synced = await synchronizeRiderActions(
    repository,
    'rider-1',
    async () => { sends += 1; throw httpError(409, 'DELIVERY_ACTION_CONFLICT'); },
    async () => [stop('delivered')],
  );
  assert.equal(sends, 2);
  assert.equal(synced.acknowledged, 0);
  const [entry] = await repository.listForRider('rider-1');
  assert.equal(entry.state, 'needs_attention');
  assert.equal(entry.idempotencyKey, 'same-key-after-conflict');
});

test('needs-attention idempotency conflicts are not retried even when stop remains open', async (t) => {
  const { RiderActionQueueRepository } = await importTypeScript('./action-queue.ts');
  const { synchronizeRiderActions } = await importTypeScript('./queue-sync.ts');
  const temp = createTempDb(t);
  const db = openQueueDatabase(temp.file);
  t.after(() => { db.database.close(); temp.cleanup(); });
  const repository = new RiderActionQueueRepository(db.adapter);
  await repository.initialize();
  await repository.enqueue('rider-1', 'order-1', deliveredRequest('conflicting-key'));
  await repository.markNeedsAttention('order-1', 'idempotency mismatch', 'IDEMPOTENCY_KEY_CONFLICT');
  let sends = 0;
  const syncResult = await synchronizeRiderActions(repository, 'rider-1', async () => { sends += 1; return result(); }, async () => [stop('open')], true);
  assert.equal(sends, 0);
  assert.equal(syncResult.attention, 0);
  assert.equal((await repository.listForRider('rider-1'))[0].state, 'needs_attention');
});

test('ambiguous successful HTTP response remains queued for same-key retry', async (t) => {
  const { RiderActionQueueRepository } = await importTypeScript('./action-queue.ts');
  const { synchronizeRiderActions } = await importTypeScript('./queue-sync.ts');
  const temp = createTempDb(t);
  const db = openQueueDatabase(temp.file);
  t.after(() => { db.database.close(); temp.cleanup(); });
  const repository = new RiderActionQueueRepository(db.adapter);
  await repository.initialize();
  const request = deliveredRequest('ambiguous-key');
  await repository.enqueue('rider-1', 'order-1', request);
  const result = await synchronizeRiderActions(repository, 'rider-1', async () => {
    const error = new Error('Malformed response body after accepted request.');
    error.status = 200;
    throw error;
  });
  assert.equal(result.retryPending, true);
  const [saved] = await repository.listForRider('rider-1');
  assert.equal(saved.state, 'queued');
  assert.equal(saved.idempotencyKey, 'ambiguous-key');
});

test('pending review stays queued locally until backend reports a resolved state', async (t) => {
  const { RiderActionQueueRepository } = await importTypeScript('./action-queue.ts');
  const temp = createTempDb(t);
  const db = openQueueDatabase(temp.file);
  t.after(() => { db.database.close(); temp.cleanup(); });
  const repository = new RiderActionQueueRepository(db.adapter);
  await repository.initialize();
  await repository.enqueue('rider-1', 'order-1', deliveredRequest());
  await repository.acknowledge('order-1', result('pending_review'));
  await repository.reconcile('rider-1', [stop('pending_review')]);
  assert.equal((await repository.listForRider('rider-1')).length, 1);
  await repository.reconcile('rider-1', [stop('delivered')]);
  assert.equal((await repository.listForRider('rider-1')).length, 1);
});

test('reviewed actions reconcile only when decision and stop status match the reviewed outcome', async () => {
  const { isAcknowledgedActionResolved } = await importTypeScript('./action-queue.ts');
  const cases = [
    { status: 'approved', reviewDecision: 'approved', outcome: 'delivered', stopStatus: 'delivered', expected: true },
    { status: 'approved', reviewDecision: 'approved', outcome: 'delivered', stopStatus: 'not_delivered', expected: false },
    { status: 'approved', reviewDecision: 'approved', outcome: 'not_delivered', stopStatus: 'not_delivered', expected: true },
    { status: 'rejected', reviewDecision: 'rejected', outcome: 'delivered', stopStatus: 'not_delivered', expected: true },
    { status: 'rejected', reviewDecision: 'rejected', outcome: 'delivered', stopStatus: 'delivered', expected: false },
    { status: 'approved', reviewDecision: 'rejected', outcome: 'delivered', stopStatus: 'delivered', expected: false },
    { status: 'rejected', reviewDecision: 'approved', outcome: 'delivered', stopStatus: 'not_delivered', expected: false },
  ];

  for (const scenario of cases) {
    const request = scenario.outcome === 'delivered'
      ? deliveredRequest()
      : { idempotencyKey: 'key-one', outcome: 'not_delivered', reason: 'gate locked' };
    const action = result(scenario.status, scenario.outcome).action;
    action.reviewDecision = scenario.reviewDecision;
    if (scenario.outcome === 'not_delivered') action.reason = 'gate locked';
    const entry = {
      state: 'acknowledged', orderId: 'order-1', riderId: 'rider-1', request, result: { action },
    };

    assert.equal(
      isAcknowledgedActionResolved(entry, stop(scenario.stopStatus)),
      scenario.expected,
      `${scenario.status}/${scenario.reviewDecision}/${scenario.outcome} with ${scenario.stopStatus}`,
    );
  }
});

test('a normal acknowledgement reconciles only against matching backend status', async (t) => {
  const { RiderActionQueueRepository } = await importTypeScript('./action-queue.ts');
  const temp = createTempDb(t);
  const db = openQueueDatabase(temp.file);
  t.after(() => { db.database.close(); temp.cleanup(); });
  const repository = new RiderActionQueueRepository(db.adapter);
  await repository.initialize();
  await repository.enqueue('rider-1', 'order-1', deliveredRequest());
  await repository.acknowledge('order-1', result('accepted'));
  await repository.reconcile('rider-1', [stop('open')]);
  assert.equal((await repository.listForRider('rider-1')).length, 1);
  await repository.reconcile('rider-1', [stop('delivered')]);
  assert.equal((await repository.listForRider('rider-1')).length, 0);
});

test('acknowledged request is retained when its server action does not match the saved payload', async (t) => {
  const { RiderActionQueueRepository } = await importTypeScript('./action-queue.ts');
  const temp = createTempDb(t);
  const db = openQueueDatabase(temp.file);
  t.after(() => { db.database.close(); temp.cleanup(); });
  const repository = new RiderActionQueueRepository(db.adapter);
  await repository.initialize();
  await repository.enqueue('rider-1', 'order-1', deliveredRequest());
  await repository.acknowledge('order-1', result('accepted', 'not_delivered'));
  await repository.reconcile('rider-1', [stop('not_delivered')]);
  assert.equal((await repository.listForRider('rider-1')).length, 1);
});

test('acknowledgement persists across restart and is not resubmitted', async (t) => {
  const { RiderActionQueueRepository } = await importTypeScript('./action-queue.ts');
  const { synchronizeRiderActions } = await importTypeScript('./queue-sync.ts');
  const temp = createTempDb(t);
  let db = openQueueDatabase(temp.file);
  let repository = new RiderActionQueueRepository(db.adapter);
  await repository.initialize();
  await repository.enqueue('rider-1', 'order-1', deliveredRequest());
  await repository.acknowledge('order-1', result());
  db.database.close();

  db = openQueueDatabase(temp.file);
  repository = new RiderActionQueueRepository(db.adapter);
  await repository.initialize();
  const [saved] = await repository.listForRider('rider-1');
  assert.equal(saved.state, 'acknowledged');
  assert.equal(saved.idempotencyKey, 'key-one');
  let sends = 0;
  await synchronizeRiderActions(repository, 'rider-1', async () => { sends += 1; return result(); });
  assert.equal(sends, 0);
  await repository.reconcile('rider-1', [stop('delivered')]);
  assert.equal((await repository.listForRider('rider-1')).length, 0);
  db.database.close();
  temp.cleanup();
});

test('location evidence helper formats device time and rejects invalid coordinates', async () => {
  const { createDeliveryEvidence, captureEvidenceFromLocation } = await importTypeScript('./evidence.ts');
  assert.deepEqual(createDeliveryEvidence(0, { latitude: 19, longitude: 72, accuracy: 5 }), {
    deviceTimestamp: '1970-01-01T00:00:00.000Z',
    gps: { latitude: 19, longitude: 72, accuracyMeters: 5 },
  });
  assert.throws(() => createDeliveryEvidence(Number.NaN, { latitude: 19, longitude: 72, accuracy: null }));
  assert.throws(() => createDeliveryEvidence(Date.now(), { latitude: 91, longitude: 72, accuracy: null }));
  let locationRead = false;
  await assert.rejects(captureEvidenceFromLocation({
    requestForegroundPermissionsAsync: async () => ({ status: 'denied' }),
    getCurrentPositionAsync: async () => { locationRead = true; throw new Error('should not request location'); },
  }, 4));
  assert.equal(locationRead, false);
  await assert.rejects(captureEvidenceFromLocation({
    requestForegroundPermissionsAsync: async () => ({ status: 'granted' }),
    getCurrentPositionAsync: async () => { throw new Error('GPS unavailable'); },
  }, 4), /GPS unavailable/);
});

test('Maps navigation uses only a supplied non-empty stop address and safely encodes it', async () => {
  const source = await readFile(new URL('./navigation.ts', import.meta.url), 'utf8');
  const { getStopMapsUrl } = await importTypeScriptSource(source);
  assert.equal(getStopMapsUrl(undefined), null);
  assert.equal(getStopMapsUrl('   '), null);
  assert.equal(getStopMapsUrl('12 Dairy Lane, Mumbai & suburbs'), 'https://www.google.com/maps/search/?api=1&query=12%20Dairy%20Lane%2C%20Mumbai%20%26%20suburbs');
  assert.equal(getStopMapsUrl('https://example.invalid/path'), 'https://www.google.com/maps/search/?api=1&query=https%3A%2F%2Fexample.invalid%2Fpath');
});

test('Rider stop details open Maps with the backend address and report navigation unavailability', async () => {
  const source = await readFile(new URL('../../app/rider/deliveries.tsx', import.meta.url), 'utf8');
  assert.match(source, /getStopMapsUrl\(stop\.customer\.address\)/);
  assert.match(source, /Linking\.openURL\(url\)/);
  assert.match(source, /No delivery address provided; navigation is unavailable/);
  assert.match(source, /Could not open a maps application for this address/);
});

test('Rider API calls use only the assigned delivery endpoints and preserve request payload', async (t) => {
  const originalBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  process.env.EXPO_PUBLIC_API_BASE_URL = 'http://localhost:5000';
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    const data = calls.length === 1 ? { stops: [] }
      : calls.length === 2 ? { products: [] }
        : calls.length === 3 ? { routeId: 'route-1', deliveryDate: '2026-12-08', startedAt: '2026-12-08T05:00:00.000Z' }
          : { action: { id: 'action-1', orderId: 'order/1', source: 'rider', outcome: 'not_delivered', reason: 'gate locked', status: 'accepted', serverReceivedAt: '2026-12-08T05:00:00.000Z' }, replayed: false };
    return new Response(JSON.stringify({ success: true, data }), { status: calls.length === 4 ? 202 : 200 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalBaseUrl === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
    else process.env.EXPO_PUBLIC_API_BASE_URL = originalBaseUrl;
  });

  const clientSource = await readFile(new URL('../../services/api-client.ts', import.meta.url), 'utf8');
  const riderSource = await readFile(new URL('./api.ts', import.meta.url), 'utf8');
  const transpiledClientSource = ts.transpileModule(clientSource, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const clientUrl = `data:text/javascript;base64,${Buffer.from(transpiledClientSource).toString('base64')}`;
  const executableRiderSource = riderSource.replace("'@/services/api-client'", JSON.stringify(clientUrl));
  const api = await importTypeScriptSource(executableRiderSource);

  await api.listTodayDeliveries('token');
  await api.getTodayLoadSummary('token');
  await api.startAssignedRoute('token', 'route/1');
  const actionRequest = { idempotencyKey: 'stored-key', outcome: 'not_delivered', reason: 'gate locked' };
  const actionResponse = await api.submitDeliveryAction('token', 'order/1', actionRequest);
  assert.equal(actionResponse.action.status, 'accepted');
  assert.deepEqual(calls.map(({ url }) => url), [
    'http://localhost:5000/deliveries/today',
    'http://localhost:5000/deliveries/today/load',
    'http://localhost:5000/deliveries/routes/route%2F1/start',
    'http://localhost:5000/deliveries/order%2F1/actions',
  ]);
  assert.equal(calls[2].options.method, 'POST');
  assert.deepEqual(JSON.parse(calls[3].options.body), actionRequest);
  assert.equal(calls[3].options.headers.get('Authorization'), 'Bearer token');
});
