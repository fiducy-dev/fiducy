import { afterAll, afterEach, beforeAll, describe } from 'bun:test';
import { expect, it, setSystemTime } from 'bun:test';
import type { AddressInfo } from 'node:net';
import { CreateTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';

import dynalite from 'dynalite';

import { createDynamoItemStore, createMemoryItemStore } from '../src';
import type { ItemStore } from '../src';

const TABLE_NAME = 'items';
const server = dynalite({ createTableMs: 0 });
const stores: Record<string, ItemStore> = { memory: createMemoryItemStore() };

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  const client = new DynamoDBClient({
    region: 'us-east-1',
    endpoint: `http://localhost:${port}`,
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' }
  });
  await client.send(
    new CreateTableCommand({
      TableName: TABLE_NAME,
      AttributeDefinitions: [{ AttributeName: 'keyID', AttributeType: 'S' }],
      KeySchema: [{ AttributeName: 'keyID', KeyType: 'HASH' }],
      BillingMode: 'PAY_PER_REQUEST'
    })
  );
  stores.DynamoDB = createDynamoItemStore(client, TABLE_NAME);
});
afterEach(() => {
  setSystemTime();
});
afterAll(() => {
  server.close();
});

function getStore(name: string): ItemStore {
  const store = stores[name];
  if (!store) throw new Error(`No store called ${name}`);
  return store;
}

for (const name of ['memory', 'DynamoDB']) {
  describe(`the ${name} store`, () => {
    it('creates an item once and never overwrites it', async () => {
      const store = getStore(name);
      expect(await store.create('once', 'first')).toBe(true);
      expect(await store.create('once', 'second')).toBe(false);
      expect(await store.read('once')).toBe('first');
      expect(await store.read('missing')).toBeNull();
    });

    it('replaces an item only while it still holds the expected value', async () => {
      const store = getStore(name);
      await store.create('replaced', 'first');
      const attempts = ['second', 'third'].map((value) =>
        store.replace('replaced', 'first', value)
      );
      expect((await Promise.all(attempts)).filter(Boolean)).toHaveLength(1);
      expect(['second', 'third']).toContain((await store.read('replaced')) ?? '');
      expect(await store.replace('absent', 'first', 'second')).toBe(false);
      expect(await store.read('absent')).toBeNull();
    });

    it('gives an item to only one of many takers', async () => {
      const store = getStore(name);
      await store.create('taken', 'value');
      const taken = await Promise.all(Array.from({ length: 10 }, () => store.take('taken')));
      expect(taken.filter((value) => value === 'value')).toHaveLength(1);
      expect(await store.read('taken')).toBeNull();
    });

    it('treats an expired item as gone', async () => {
      const store = getStore(name);
      const expiresAt = new Date(Date.now() + 60_000);
      await store.create('expiring-read', 'value', expiresAt);
      await store.create('expiring-take', 'value', expiresAt);
      expect(await store.read('expiring-read')).toBe('value');
      setSystemTime(new Date(Date.now() + 61_000));
      expect(await store.read('expiring-read')).toBeNull();
      expect(await store.take('expiring-take')).toBeNull();
    });
  });
}
