import { DeleteItemCommand, GetItemCommand, PutItemCommand } from '@aws-sdk/client-dynamodb';
import type { AttributeValue, DynamoDBClient, PutItemCommandInput } from '@aws-sdk/client-dynamodb';

import type { ItemStore } from './types.ts';

export function createMemoryItemStore(): ItemStore {
  const items = new Map<string, { value: string; expiresAt?: Date }>();
  const read = (key: string) => {
    const item = items.get(key);
    return item && !isExpired(item.expiresAt?.getTime()) ? item.value : null;
  };
  return {
    create: async (key, value, expiresAt) => {
      if (items.has(key)) return false;
      items.set(key, { value, expiresAt });
      return true;
    },
    read: async (key) => read(key),
    replace: async (key, oldValue, newValue) => {
      if (read(key) !== oldValue) return false;
      items.set(key, { value: newValue });
      return true;
    },
    take: async (key) => {
      const value = read(key);
      items.delete(key);
      return value;
    }
  };
}

export function createDynamoItemStore(
  client: Pick<DynamoDBClient, 'send'>,
  tableName: string
): ItemStore {
  const locate = (key: string) => ({ TableName: tableName, Key: { keyID: { S: key } } });
  const putIfAllowed = async (input: Omit<PutItemCommandInput, 'TableName'>) => {
    try {
      await client.send(new PutItemCommand({ TableName: tableName, ...input }));
      return true;
    } catch (error) {
      if (error instanceof Error && error.name === 'ConditionalCheckFailedException') return false;
      throw error;
    }
  };
  return {
    create: (key, value, expiresAt) => {
      const item: Record<string, AttributeValue> = { keyID: { S: key }, value: { S: value } };
      if (expiresAt) item.expiresAt = { N: String(Math.floor(expiresAt.getTime() / 1000)) };
      return putIfAllowed({ Item: item, ConditionExpression: 'attribute_not_exists(keyID)' });
    },
    replace: (key, oldValue, newValue) =>
      putIfAllowed({
        Item: { keyID: { S: key }, value: { S: newValue } },
        ConditionExpression: '#value = :oldValue',
        ExpressionAttributeNames: { '#value': 'value' },
        ExpressionAttributeValues: { ':oldValue': { S: oldValue } }
      }),
    read: async (key) => {
      const command = new GetItemCommand({ ...locate(key), ConsistentRead: true });
      return readValue((await client.send(command)).Item);
    },
    take: async (key) => {
      const command = new DeleteItemCommand({ ...locate(key), ReturnValues: 'ALL_OLD' });
      return readValue((await client.send(command)).Attributes);
    }
  };
}

function readValue(item: Record<string, AttributeValue> | undefined): string | null {
  const expiresAt = item?.expiresAt?.N;
  if (expiresAt && isExpired(Number(expiresAt) * 1000)) return null;
  return item?.value?.S ?? null;
}

function isExpired(expiresAt: number | undefined): boolean {
  return expiresAt !== undefined && expiresAt <= Date.now();
}
