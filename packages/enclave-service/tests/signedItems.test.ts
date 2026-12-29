import { afterEach, beforeEach, describe, expect, it, setSystemTime } from 'bun:test';

import { generateRandomBytes } from '@fiducy/enclave-channel';
import { createLocalSecretSource, createMemoryItemStore } from '@fiducy/fiducy-share';
import type { ItemStore } from '@fiducy/fiducy-share';

import { createSignedItemStore } from '../src';
import { createTamperCheck } from '../src/tamperCheck.ts';

const MINUTE_MILLISECONDS = 60_000;

let table: ItemStore;
let items: ItemStore;

beforeEach(() => {
  table = createMemoryItemStore();
  const secrets = createLocalSecretSource(generateRandomBytes(32), 'check');
  items = createSignedItemStore(table, createTamperCheck(createMemoryItemStore(), secrets));
});
afterEach(() => {
  setSystemTime();
});

async function overwrite(key: string, value: string) {
  await table.take(key);
  await table.create(key, value);
}

describe('a table that others can write to', () => {
  it('works like a plain table for the enclave', async () => {
    expect(await items.create('session', 'one')).toBe(true);
    expect(await items.create('session', 'two')).toBe(false);
    expect(await items.replace('session', 'other', 'two')).toBe(false);
    expect(await items.replace('session', 'one', 'two')).toBe(true);
    expect(await items.read('session')).toBe('two');
    expect(await items.take('session')).toBe('two');
    expect(await items.read('session')).toBeNull();
  });

  it('ignores a row the enclave did not write', async () => {
    const forged = { value: 'one', expiresAt: null, check: 'AAAA' };
    for (const row of ['one', '{}', 'null', JSON.stringify(forged)]) {
      await overwrite('session', row);
      expect(await items.read('session')).toBeNull();
      expect(await items.replace('session', 'one', 'two')).toBe(false);
    }
  });

  it('ignores a changed row and a row copied from another key', async () => {
    await items.create('first', 'one');
    const row = (await table.read('first')) ?? '';
    await overwrite('second', row);
    expect(await items.read('second')).toBeNull();
    await overwrite('first', row.replace('one', 'two'));
    expect(await items.take('first')).toBeNull();
  });

  it('keeps the end date even when the table loses it', async () => {
    await items.create('session', 'one', new Date(Date.now() + MINUTE_MILLISECONDS));
    await overwrite('session', (await table.read('session')) ?? '');
    expect(await items.replace('session', 'one', 'two')).toBe(true);
    expect(await items.read('session')).toBe('two');
    setSystemTime(Date.now() + 2 * MINUTE_MILLISECONDS);
    expect(await items.read('session')).toBeNull();
  });
});
