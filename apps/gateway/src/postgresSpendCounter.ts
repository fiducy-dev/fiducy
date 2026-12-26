import { fail, succeed } from '@fiducy/core';

import { POSTGRES_SPEND_TABLE } from './constants';
import { createExpirySweeper, createPostgresTable } from './postgresDatabase';

import type { SQL } from 'bun';
import type { PostgresKeyStoreOptions, SpendCharge, SpendCounter } from './types';

function sortCharges(charges: SpendCharge[]) {
  return charges
    .map((charge, index) => ({ charge, index }))
    .sort((first, second) => (first.charge.counterID < second.charge.counterID ? -1 : 1));
}

async function addSpend(database: SQL, charge: SpendCharge, limit: number | null) {
  const { counterID, amount, expiresAt } = charge;
  const rows = await database`insert into ${database(POSTGRES_SPEND_TABLE)} as counter
    (counter_id, spent, expires_at)
    values (${counterID}, ${String(amount)}::numeric, ${new Date(expiresAt * 1000)})
    on conflict (counter_id) do update
      set spent = counter.spent + excluded.spent, expires_at = excluded.expires_at
      where ${limit === null ? null : String(limit)}::numeric is null
        or counter.spent + excluded.spent <= ${limit === null ? null : String(limit)}::numeric
    returning counter_id`;
  return rows.length > 0;
}

export function createPostgresSpendCounter({ databaseURL }: PostgresKeyStoreOptions): SpendCounter {
  const openTable = createPostgresTable(
    databaseURL,
    `create table if not exists ${POSTGRES_SPEND_TABLE} (
      counter_id text primary key,
      spent numeric not null,
      expires_at timestamptz not null
    )`
  );
  const sweepExpired = createExpirySweeper(POSTGRES_SPEND_TABLE);
  return {
    reserveSpend: async (charges) => {
      if (charges.length === 0) return succeed(null);
      const oversizedIndex = charges.findIndex((charge) => charge.amount > charge.limit);
      if (oversizedIndex !== -1) return fail(oversizedIndex);
      const database = await openTable();
      await sweepExpired(database);
      let fullIndex: number | null = null;
      try {
        await database.begin(async (transaction) => {
          for (const { charge, index } of sortCharges(charges)) {
            if (await addSpend(transaction, charge, charge.limit)) continue;
            fullIndex = index;
            throw new Error('A spend counter is full');
          }
        });
        return succeed(null);
      } catch (error) {
        if (fullIndex === null) throw error;
        return fail(fullIndex);
      }
    },
    adjustSpend: async (charges) => {
      const database = await openTable();
      await Promise.all(charges.map((charge) => addSpend(database, charge, null)));
    }
  };
}
