import { createExpirySweeper, createPostgresTable } from './postgresDatabase';

import type { ItemStore } from '@fiducy/fiducy-share';
import type { PostgresTableOptions, StoredItemRow } from './types';

function readValue(row: StoredItemRow | undefined): string | null {
  if (!row) return null;
  const isExpired = row.expires_at !== null && row.expires_at.getTime() <= Date.now();
  return isExpired ? null : row.value;
}

export function createPostgresItemStore({
  databaseURL,
  tableName
}: PostgresTableOptions): ItemStore {
  const openTable = createPostgresTable(
    databaseURL,
    `create table if not exists ${tableName} (
      key text primary key,
      value text not null,
      expires_at timestamptz
    )`
  );
  const sweepExpired = createExpirySweeper(tableName);
  return {
    create: async (key, value, expiresAt) => {
      const database = await openTable();
      await sweepExpired(database);
      const rows = await database`insert into ${database(tableName)} (key, value, expires_at)
        values (${key}, ${value}, ${expiresAt ?? null})
        on conflict (key) do nothing returning key`;
      return rows.length > 0;
    },
    read: async (key) => {
      const database = await openTable();
      const rows: StoredItemRow[] = await database`select value, expires_at
        from ${database(tableName)} where key = ${key}`;
      return readValue(rows[0]);
    },
    replace: async (key, oldValue, newValue) => {
      const database = await openTable();
      const rows = await database`update ${database(tableName)}
        set value = ${newValue}, expires_at = null
        where key = ${key} and value = ${oldValue}
          and (expires_at is null or expires_at > ${new Date()})
        returning key`;
      return rows.length > 0;
    },
    take: async (key) => {
      const database = await openTable();
      const rows: StoredItemRow[] = await database`delete from ${database(tableName)}
        where key = ${key} returning value, expires_at`;
      return readValue(rows[0]);
    }
  };
}
