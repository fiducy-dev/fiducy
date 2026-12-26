import { SQL } from 'bun';

import { POSTGRES_SWEEP_INTERVAL_MILLISECONDS } from './constants';

const databases = new Map<string, SQL>();

function openDatabase(databaseURL: string): SQL {
  const opened = databases.get(databaseURL);
  if (opened) return opened;
  const database = new SQL({ url: databaseURL, prepare: false });
  databases.set(databaseURL, database);
  return database;
}

export function createPostgresTable(databaseURL: string, createStatement: string) {
  const database = openDatabase(databaseURL);
  let pendingTable: Promise<unknown> | null = null;
  return async (): Promise<SQL> => {
    pendingTable ??= database.unsafe(createStatement).catch((error) => {
      pendingTable = null;
      throw error;
    });
    await pendingTable;
    return database;
  };
}

export function createExpirySweeper(tableName: string) {
  let nextSweepAt = 0;
  return async (database: SQL): Promise<void> => {
    if (Date.now() < nextSweepAt) return;
    nextSweepAt = Date.now() + POSTGRES_SWEEP_INTERVAL_MILLISECONDS;
    await database`delete from ${database(tableName)} where expires_at < ${new Date()}`;
  };
}

export function readDatabaseURL(): string | undefined {
  return process.env.DATABASE_URL ?? process.env.POSTGRES_URL;
}
