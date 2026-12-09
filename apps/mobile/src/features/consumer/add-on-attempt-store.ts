import * as SQLite from 'expo-sqlite';

import { AddOnAttemptRepository, type AddOnAttemptDatabase, type AddOnState } from './add-on-attempt-repository';

let repositoryPromise: Promise<AddOnAttemptRepository> | undefined;

async function getRepository() {
  repositoryPromise ??= SQLite.openDatabaseAsync('worli-consumer-recharges.db').then(async (database) => {
    const repository = new AddOnAttemptRepository(database as AddOnAttemptDatabase);
    await repository.initialize();
    return repository;
  });
  return repositoryPromise;
}

export async function getConsumerAddOnState(userId: string): Promise<AddOnState> {
  return (await getRepository()).get(userId);
}

export async function saveConsumerAddOnState(userId: string, state: AddOnState): Promise<void> {
  await (await getRepository()).save(userId, state);
}
