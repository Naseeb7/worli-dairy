import type { SQLiteDatabase } from 'expo-sqlite';
import type { ConsumerAddOnContract } from '@worli-dairy/shared';

export type AddOnAttempt = { productId: string; quantity: number; idempotencyKey: string };
export type AddOnState = { attempt?: AddOnAttempt; lastResult?: ConsumerAddOnContract };
export type AddOnAttemptDatabase = Pick<SQLiteDatabase, 'execAsync' | 'runAsync' | 'getFirstAsync'>;

export class AddOnAttemptRepository {
  constructor(private readonly database: AddOnAttemptDatabase) {}

  async initialize(): Promise<void> {
    await this.database.execAsync('CREATE TABLE IF NOT EXISTS consumer_add_on_state (user_id TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL)');
  }

  async get(userId: string): Promise<AddOnState> {
    const row = await this.database.getFirstAsync<{ payload: string }>(
      'SELECT payload FROM consumer_add_on_state WHERE user_id = ?', userId,
    );
    if (!row) return {};
    try {
      const payload: unknown = JSON.parse(row.payload);
      return isAddOnState(payload) ? payload : {};
    } catch {
      return {};
    }
  }

  async save(userId: string, state: AddOnState): Promise<void> {
    await this.database.runAsync(
      'INSERT INTO consumer_add_on_state (user_id, payload) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET payload = excluded.payload',
      userId,
      JSON.stringify(state),
    );
  }
}

function isAddOnState(value: unknown): value is AddOnState {
  if (typeof value !== 'object' || value === null) return false;
  const state = value as Record<string, unknown>;
  const attemptValid = state.attempt === undefined || (
    typeof state.attempt === 'object' && state.attempt !== null
    && typeof (state.attempt as Record<string, unknown>).productId === 'string'
    && Number.isSafeInteger((state.attempt as Record<string, unknown>).quantity)
    && typeof (state.attempt as Record<string, unknown>).idempotencyKey === 'string'
  );
  const resultValid = state.lastResult === undefined || (
    typeof state.lastResult === 'object' && state.lastResult !== null
    && typeof (state.lastResult as Record<string, unknown>).id === 'string'
  );
  return attemptValid && resultValid;
}
