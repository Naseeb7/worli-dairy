import type { SQLiteDatabase } from 'expo-sqlite';
import type {
  DeliveryActionStatus,
  DeliveryStopContract,
  RiderDeliveryActionRequestContract,
  RiderDeliveryActionResultContract,
} from '@worli-dairy/shared';

export type RiderActionQueueState = 'queued' | 'acknowledged' | 'needs_attention';

export type RiderActionQueueEntry = {
  orderId: string;
  riderId: string;
  idempotencyKey: string;
  request: RiderDeliveryActionRequestContract;
  state: RiderActionQueueState;
  createdAt: string;
  attemptCount: number;
  lastError: string | null;
  serverActionStatus: DeliveryActionStatus | null;
  result: RiderDeliveryActionResultContract | null;
};

type RiderActionQueueRow = {
  order_id: string;
  rider_id: string;
  idempotency_key: string;
  payload_json: string;
  state: RiderActionQueueState;
  created_at: string;
  attempt_count: number;
  last_error: string | null;
  server_action_status: DeliveryActionStatus | null;
  result_json: string | null;
};

export type ActionQueueDatabase = Pick<SQLiteDatabase, 'execAsync' | 'runAsync' | 'getFirstAsync' | 'getAllAsync'>;

export class DuplicateRiderActionError extends Error {
  constructor(orderId: string) {
    super(`A delivery action for order ${orderId} is already queued or awaiting resolution.`);
    this.name = 'DuplicateRiderActionError';
  }
}

export class RiderActionQueueRepository {
  constructor(private readonly database: ActionQueueDatabase) {}

  async initialize(): Promise<void> {
    await this.database.execAsync(`
      CREATE TABLE IF NOT EXISTS rider_delivery_actions (
        order_id TEXT PRIMARY KEY NOT NULL,
        rider_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        payload_json TEXT NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('queued', 'acknowledged', 'needs_attention')),
        created_at TEXT NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        server_action_status TEXT,
        result_json TEXT
      );
      CREATE INDEX IF NOT EXISTS rider_delivery_actions_rider_state
        ON rider_delivery_actions (rider_id, state, created_at);
    `);
  }

  async enqueue(
    riderId: string,
    orderId: string,
    request: RiderDeliveryActionRequestContract,
    createdAt = new Date().toISOString(),
  ): Promise<RiderActionQueueEntry> {
    if (request.idempotencyKey.trim().length === 0 || request.idempotencyKey.length > 128) {
      throw new Error('The delivery action has an invalid idempotency key.');
    }

    const existing = await this.database.getFirstAsync<{ order_id: string }>(
      'SELECT order_id FROM rider_delivery_actions WHERE order_id = ?',
      orderId,
    );
    if (existing) throw new DuplicateRiderActionError(orderId);

    const payloadJson = JSON.stringify(request);
    try {
      await this.database.runAsync(
        `INSERT INTO rider_delivery_actions
          (order_id, rider_id, idempotency_key, payload_json, state, created_at)
         VALUES (?, ?, ?, ?, 'queued', ?)`,
        orderId,
        riderId,
        request.idempotencyKey,
        payloadJson,
        createdAt,
      );
    } catch (cause) {
      if (isUniqueConstraintError(cause)) throw new DuplicateRiderActionError(orderId);
      throw cause;
    }

    return {
      orderId,
      riderId,
      idempotencyKey: request.idempotencyKey,
      request: JSON.parse(payloadJson) as RiderDeliveryActionRequestContract,
      state: 'queued',
      createdAt,
      attemptCount: 0,
      lastError: null,
      serverActionStatus: null,
      result: null,
    };
  }

  async listForRider(riderId: string): Promise<RiderActionQueueEntry[]> {
    const rows = await this.database.getAllAsync<RiderActionQueueRow>(
      'SELECT * FROM rider_delivery_actions WHERE rider_id = ? ORDER BY created_at ASC, order_id ASC',
      riderId,
    );
    return rows.map(rowToEntry);
  }

  async markAttempted(orderId: string): Promise<void> {
    await this.database.runAsync(
      `UPDATE rider_delivery_actions
       SET attempt_count = attempt_count + 1, last_error = NULL
       WHERE order_id = ? AND state = 'queued'`,
      orderId,
    );
  }

  async keepQueued(orderId: string, error: string): Promise<void> {
    await this.database.runAsync(
      `UPDATE rider_delivery_actions SET state = 'queued', last_error = ?
       WHERE order_id = ? AND state = 'queued'`,
      error,
      orderId,
    );
  }

  async markNeedsAttention(orderId: string, error: string): Promise<void> {
    await this.database.runAsync(
      `UPDATE rider_delivery_actions SET state = 'needs_attention', last_error = ?
       WHERE order_id = ? AND state != 'acknowledged'`,
      error,
      orderId,
    );
  }

  async acknowledge(orderId: string, result: RiderDeliveryActionResultContract): Promise<void> {
    await this.database.runAsync(
      `UPDATE rider_delivery_actions
       SET state = 'acknowledged', server_action_status = ?, result_json = ?, last_error = NULL
       WHERE order_id = ?`,
      result.action.status,
      JSON.stringify(result),
      orderId,
    );
  }

  async remove(orderId: string): Promise<void> {
    await this.database.runAsync('DELETE FROM rider_delivery_actions WHERE order_id = ?', orderId);
  }

  async reconcile(riderId: string, stops: readonly DeliveryStopContract[]): Promise<void> {
    const stopByOrderId = new Map(stops.map((stop) => [stop.orderId, stop]));
    const entries = await this.listForRider(riderId);

    for (const entry of entries) {
      if (entry.state !== 'acknowledged' || !entry.result) continue;
      const stop = stopByOrderId.get(entry.orderId);
      if (stop && isAcknowledgedActionResolved(entry, stop)) await this.remove(entry.orderId);
    }
  }
}

export function isAcknowledgedActionResolved(
  entry: RiderActionQueueEntry,
  stop: DeliveryStopContract,
): boolean {
  if (entry.state !== 'acknowledged' || !entry.result) return false;

  if (entry.result.action.status === 'pending_review') {
    return stop.deliveryStatus === 'delivered' || stop.deliveryStatus === 'not_delivered';
  }

  return stop.deliveryStatus === entry.result.action.outcome;
}

function rowToEntry(row: RiderActionQueueRow): RiderActionQueueEntry {
  const request = JSON.parse(row.payload_json) as RiderDeliveryActionRequestContract;
  if (request.idempotencyKey !== row.idempotency_key) {
    throw new Error(`Stored delivery action ${row.order_id} has a mismatched idempotency key.`);
  }
  return {
    orderId: row.order_id,
    riderId: row.rider_id,
    idempotencyKey: row.idempotency_key,
    request,
    state: row.state,
    createdAt: row.created_at,
    attemptCount: row.attempt_count,
    lastError: row.last_error,
    serverActionStatus: row.server_action_status,
    result: row.result_json ? JSON.parse(row.result_json) as RiderDeliveryActionResultContract : null,
  };
}

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed: rider_delivery_actions\.(order_id|idempotency_key)/i.test(error.message);
}
