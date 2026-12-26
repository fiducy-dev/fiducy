import { POSTGRES_BLOBS_TABLE } from './constants';
import { createPostgresTable } from './postgresDatabase';

import type { BlobStore, PostgresKeyStoreOptions } from './types';

export function createPostgresBlobStore({ databaseURL }: PostgresKeyStoreOptions): BlobStore {
  const openTable = createPostgresTable(
    databaseURL,
    `create table if not exists ${POSTGRES_BLOBS_TABLE} (name text primary key, bytes text not null)`
  );
  return {
    readBlob: async (name) => {
      const database = await openTable();
      const rows: Array<{ bytes: string }> = await database`select bytes
        from ${database(POSTGRES_BLOBS_TABLE)} where name = ${name}`;
      return rows[0] ? new Uint8Array(Buffer.from(rows[0].bytes, 'base64')) : null;
    },
    writeBlob: async (name, bytes) => {
      const database = await openTable();
      await database`insert into ${database(POSTGRES_BLOBS_TABLE)} (name, bytes)
        values (${name}, ${Buffer.from(bytes).toString('base64')})
        on conflict (name) do update set bytes = excluded.bytes`;
    }
  };
}
