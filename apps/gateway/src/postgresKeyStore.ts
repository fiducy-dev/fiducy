import { POSTGRES_KEYS_TABLE } from './constants';
import { createPostgresTable } from './postgresDatabase';

import type { SealedRecord } from '@fiducy/core';
import type { KeyStore, PostgresKeyStoreOptions, SealedRecordRow } from './types';

function fromRow(row: SealedRecordRow | undefined): SealedRecord | null {
  if (!row) return null;
  return {
    keyID: row.key_id,
    appID: row.app_id,
    ciphertext: row.ciphertext,
    iv: row.iv,
    wrappedShareB: row.wrapped_share_b
  };
}

export function createPostgresKeyStore({ databaseURL }: PostgresKeyStoreOptions): KeyStore {
  const openTable = createPostgresTable(
    databaseURL,
    `create table if not exists ${POSTGRES_KEYS_TABLE} (
      key_id text primary key,
      app_id text not null,
      ciphertext text not null,
      iv text not null,
      wrapped_share_b text not null,
      created_at timestamptz not null default now()
    )`
  );
  return {
    saveRecord: async (record) => {
      const database = await openTable();
      await database`insert into ${database(POSTGRES_KEYS_TABLE)}
        (key_id, app_id, ciphertext, iv, wrapped_share_b)
        values (${record.keyID}, ${record.appID}, ${record.ciphertext}, ${record.iv}, ${record.wrappedShareB})`;
    },
    findRecord: async (keyID) => {
      const database = await openTable();
      const rows: SealedRecordRow[] = await database`select * from ${database(POSTGRES_KEYS_TABLE)}
        where key_id = ${keyID}`;
      return fromRow(rows[0]);
    },
    deleteRecord: async (keyID) => {
      const database = await openTable();
      const rows = await database`delete from ${database(POSTGRES_KEYS_TABLE)}
        where key_id = ${keyID} returning key_id`;
      return rows.length > 0;
    }
  };
}
