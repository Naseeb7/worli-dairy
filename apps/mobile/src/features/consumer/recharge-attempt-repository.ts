import type { SQLiteDatabase } from 'expo-sqlite';

import type { RechargeAttempt } from './recharge-attempt-store';

export type RechargeAttemptDatabase = Pick<SQLiteDatabase, 'execAsync' | 'runAsync' | 'getFirstAsync'>;

export class RechargeAttemptRepository {
  constructor(private readonly database: RechargeAttemptDatabase) {}

  async initialize(): Promise<void> {
    await this.database.execAsync('CREATE TABLE IF NOT EXISTS consumer_recharge_attempts (user_id TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL)');
  }

  async get(userId: string): Promise<RechargeAttempt | null> {
    const row = await this.database.getFirstAsync<{ payload: string }>(
      'SELECT payload FROM consumer_recharge_attempts WHERE user_id = ?', userId,
    );
    if (!row) return null;
    try {
      const payload: unknown = JSON.parse(row.payload);
      return isRechargeAttempt(payload) ? payload : null;
    } catch {
      return null;
    }
  }

  async save(userId: string, attempt: RechargeAttempt): Promise<void> {
    await this.database.runAsync(
      'INSERT INTO consumer_recharge_attempts (user_id, payload) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET payload = excluded.payload',
      userId,
      JSON.stringify(attempt),
    );
  }

  async clear(userId: string): Promise<void> {
    await this.database.runAsync('DELETE FROM consumer_recharge_attempts WHERE user_id = ?', userId);
  }
}

function isRechargeAttempt(value: unknown): value is RechargeAttempt {
  if (typeof value !== 'object' || value === null || !('kind' in value)) return false;
  const attempt = value as Record<string, unknown>;
  if (attempt.kind === 'create') {
    return Number.isSafeInteger(attempt.amountPaise) && typeof attempt.idempotencyKey === 'string'
      && (attempt.rechargeId === undefined || typeof attempt.rechargeId === 'string');
  }
  if (attempt.kind === 'checkout') {
    return typeof attempt.recharge === 'object' && attempt.recharge !== null;
  }
  return attempt.kind === 'pending' && typeof attempt.rechargeId === 'string'
    && typeof attempt.reconciliationRequired === 'boolean';
}
