import type { DeliveryStopContract, RiderDeliveryActionRequestContract, RiderDeliveryActionResultContract } from '@worli-dairy/shared';

import type { RiderActionQueueRepository } from './action-queue';

export type ActionSender = (orderId: string, request: RiderDeliveryActionRequestContract) => Promise<RiderDeliveryActionResultContract>;
export type TodayStopsFetcher = () => Promise<DeliveryStopContract[]>;
export type QueueSyncResult = { acknowledged: number; attention: number; retryPending: boolean; unauthorized: boolean };

const syncInFlight = new Map<string, { promise: Promise<QueueSyncResult>; recoveringAttention: boolean }>();

export async function synchronizeRiderActions(
  repository: RiderActionQueueRepository,
  riderId: string,
  send: ActionSender,
  fetchTodayStops?: TodayStopsFetcher,
  recoverNeedsAttention = false,
): Promise<QueueSyncResult> {
  const inFlight = syncInFlight.get(riderId);
  if (inFlight) {
    const result = await inFlight.promise;
    if (!recoverNeedsAttention || inFlight.recoveringAttention) return result;
    return synchronizeRiderActions(repository, riderId, send, fetchTodayStops, true);
  }

  const task = synchronizePending(repository, riderId, send, fetchTodayStops, recoverNeedsAttention);
  syncInFlight.set(riderId, { promise: task, recoveringAttention: recoverNeedsAttention });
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
  fetchTodayStops: TodayStopsFetcher | undefined,
  recoverNeedsAttention: boolean,
): Promise<QueueSyncResult> {
  const result: QueueSyncResult = { acknowledged: 0, attention: 0, retryPending: false, unauthorized: false };

  if (recoverNeedsAttention && fetchTodayStops) {
    try {
      await repository.reconcile(riderId, await fetchTodayStops());
    } catch (error) {
      if (getHttpStatus(error) === 401) result.unauthorized = true;
      // A failed reconciliation must never cause an attention item to be retried.
      result.retryPending = !result.unauthorized;
    }
  }

  const entries = await repository.listForRider(riderId);
  for (const initialEntry of entries) {
    if (initialEntry.state !== 'queued') continue;
    let retryAfterConflict = true;
    let entry = initialEntry;

    while (entry.state === 'queued') {
      await repository.markAttempted(entry.orderId);
      try {
        const response = await send(entry.orderId, entry.request);
        if (response.action.status === 'rejected' && !response.action.reviewDecision) {
          await repository.markNeedsAttention(
            entry.orderId,
            'The backend rejected this action. The delivery stop remains unchanged; check its current status before taking further action.',
            'DELIVERY_ACTION_REJECTED',
          );
          result.attention += 1;
          break;
        }
        await repository.acknowledge(entry.orderId, response);
        result.acknowledged += 1;
        break;
      } catch (error) {
        const status = getHttpStatus(error);
        if (status === 401) {
          await repository.keepQueued(entry.orderId, 'Session expired. Sign in again to retry this action.');
          result.unauthorized = true;
          return result;
        }

        if (status === 409) {
          const code = getApiErrorCode(error);
          await repository.markNeedsAttention(entry.orderId, errorMessage(error), code);
          if (!fetchTodayStops) {
            result.attention += 1;
            break;
          }

          try {
            const stops = await fetchTodayStops();
            await repository.reconcile(entry.riderId, stops, { requeueConflictedStops: retryAfterConflict });
            const [current] = (await repository.listForRider(entry.riderId)).filter((item) => item.orderId === entry.orderId);
            if (current?.state === 'queued' && retryAfterConflict) {
              entry = current;
              retryAfterConflict = false;
              continue;
            }
            result.attention += 1;
          } catch (reconciliationError) {
            const message = getHttpStatus(reconciliationError) === 401
              ? 'Session expired while checking the delivery state. Sign in again to continue reconciliation.'
              : `Could not verify the delivery state after a conflict: ${errorMessage(reconciliationError)}`;
            await repository.markNeedsAttention(entry.orderId, message, code);
            if (getHttpStatus(reconciliationError) === 401) result.unauthorized = true;
            else result.retryPending = true;
          }
          break;
        }

        // Non-4xx failures include network errors, ambiguous 2xx parsing failures, and server errors.
        if (status === null || status < 400 || status === 408 || status === 429 || status >= 500) {
          await repository.keepQueued(entry.orderId, errorMessage(error));
          result.retryPending = true;
          break;
        }
        await repository.markNeedsAttention(entry.orderId, errorMessage(error), getApiErrorCode(error));
        result.attention += 1;
        break;
      }
    }
  }
  return result;
}

function getHttpStatus(error: unknown): number | null {
  if (typeof error !== 'object' || error === null || !('status' in error)) return null;
  return typeof error.status === 'number' ? error.status : null;
}

function getApiErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('response' in error)) return null;
  const response = error.response;
  if (typeof response !== 'object' || response === null || !('error' in response)) return null;
  const apiError = response.error;
  return typeof apiError === 'object' && apiError !== null && 'code' in apiError && typeof apiError.code === 'string'
    ? apiError.code
    : null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The action could not be synchronized.';
}
