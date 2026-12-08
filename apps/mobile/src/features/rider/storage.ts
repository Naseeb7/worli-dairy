import * as SQLite from 'expo-sqlite';

import { RiderActionQueueRepository } from './action-queue';

let repositoryPromise: Promise<RiderActionQueueRepository> | undefined;

export function getRiderActionQueue(): Promise<RiderActionQueueRepository> {
  repositoryPromise ??= SQLite.openDatabaseAsync('rider-delivery-actions.db').then(async (database) => {
    const repository = new RiderActionQueueRepository(database);
    await repository.initialize();
    return repository;
  });
  return repositoryPromise;
}
