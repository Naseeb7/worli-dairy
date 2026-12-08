import type { RiderDeliveryActionRequestContract, RiderDeliveryActionResultContract } from '@worli-dairy/shared';

import type { RiderActionQueueRepository } from './action-queue';

export type ActionSender = (orderId: string, request: RiderDeliveryActionRequestContract) => Promise<RiderDeliveryActionResultContract>;

export type QueueSyncResult = { acknowledged: number; attention: number; retryPending: boolean; unauthorized: boolean };

const syncInFlight = new Map<string, Promise<QueueSyncResult>>();

export async function synchronizeRiderActions(
  repository: RiderActionQueueRepository,
  riderId: string,
  send: ActionSender,
): Promise<QueueSyncResult> {
  const inFlight = syncInFlight.get(riderId);
  if (inFlight) return inFlight;
  const task = synchronizePending(repository, riderId, send);
  syncInFlight.set(riderId, task);
  try {
    return await task;
  } finally {
    syncInFlight.delete(riderId);
  }
}

async function synchronizePending(
  repository: RiderActionQueueRepository,
  riderId: string,
  send: ActionSender,
): Promise<QueueSyncResult> {
  const result: QueueSyncResult = { acknowledged: 0, attention: 0, retryPending: false, unauthorized: false };
  const entries = await repository.listForRider(riderId);

  for (const entry of entries) {
    if (entry.state !== 'queued') continue;
    await repository.markAttempted(entry.orderId);
    try {
      const response = await send(entry.orderId, entry.request);
      await repository.acknowledge(entry.orderId, response);
      result.acknowledged += 1;
    } catch (error) {
      const status = getHttpStatus(error);
      if (status === 401) {
        await repository.keepQueued(entry.orderId, 'Session expired. Sign in again to retry this action.');
        result.unauthorized = true;
        break;
      }
      // Non-4xx failures include network errors, ambiguous 2xx parsing failures, and server errors.
      if (status === null || status < 400 || status === 408 || status === 429 || status >= 500) {
        await repository.keepQueued(entry.orderId, errorMessage(error));
        result.retryPending = true;
        break;
      }
      await repository.markNeedsAttention(entry.orderId, errorMessage(error));
      result.attention += 1;
    }
  }
  return result;
}

function getHttpStatus(error: unknown): number | null {
  if (typeof error !== 'object' || error === null || !('status' in error)) return null;
  return typeof error.status === 'number' ? error.status : null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The action could not be synchronized.';
}
