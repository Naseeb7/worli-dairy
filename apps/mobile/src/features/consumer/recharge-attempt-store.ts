import * as SQLite from 'expo-sqlite';

import { RechargeAttemptRepository, type RechargeAttemptDatabase } from './recharge-attempt-repository';
import type { RechargeCreation } from './types';
import type { RazorpayCheckoutResult } from './razorpay-checkout';

export type RechargeAttempt =
  | { kind: 'create'; amountPaise: number; idempotencyKey: string; rechargeId?: string }
  | { kind: 'checkout'; recharge: RechargeCreation; result?: RazorpayCheckoutResult }
  | { kind: 'pending'; rechargeId: string; reconciliationRequired: boolean };

let repositoryPromise: Promise<RechargeAttemptRepository> | undefined;

async function getRepository() {
  repositoryPromise ??= SQLite.openDatabaseAsync('worli-consumer-recharges.db').then(async (database) => {
    const repository = new RechargeAttemptRepository(database as RechargeAttemptDatabase);
    await repository.initialize();
    return repository;
  });
  return repositoryPromise;
}

export async function getRechargeAttempt(userId: string): Promise<RechargeAttempt | null> {
  return (await getRepository()).get(userId);
}

export async function saveRechargeAttempt(userId: string, attempt: RechargeAttempt): Promise<void> {
  await (await getRepository()).save(userId, attempt);
}

export async function clearRechargeAttempt(userId: string): Promise<void> {
  await (await getRepository()).clear(userId);
}
