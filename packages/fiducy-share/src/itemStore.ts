import { DeleteItemCommand, GetItemCommand, PutItemCommand } from '@aws-sdk/client-dynamodb';
import type { AttributeValue, DynamoDBClient } from '@aws-sdk/client-dynamodb';

// The three things the vault needs from a database. Each is one atomic step, so two requests at
// the same moment can't both create the same item or both take it.
export interface ItemStore {
  // Returns false, and changes nothing, if the key is taken.
  create: (key: string, value: string, expiresAt?: Date) => Promise<boolean>;
  read: (key: string) => Promise<string | null>;
  // Deletes the item and returns what it held.
  take: (key: string) => Promise<string | null>;
}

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
    take: async (key) => {
      const value = read(key);
      items.delete(key);
      return value;
    }
  };
}

// Uses the same attribute names as the table in infra/aws/key.yaml.
export function createDynamoItemStore(
  client: Pick<DynamoDBClient, 'send'>,
  tableName: string
): ItemStore {
  const locate = (key: string) => ({ TableName: tableName, Key: { keyID: { S: key } } });
  return {
    create: async (key, value, expiresAt) => {
      const item: Record<string, AttributeValue> = { keyID: { S: key }, value: { S: value } };
      if (expiresAt) item.expiresAt = { N: String(Math.floor(expiresAt.getTime() / 1000)) };
      const command = new PutItemCommand({
        TableName: tableName,
        Item: item,
        ConditionExpression: 'attribute_not_exists(keyID)'
      });
      try {
        await client.send(command);
        return true;
      } catch (error) {
        if (error instanceof Error && error.name === 'ConditionalCheckFailedException')
          return false;
        throw error;
      }
    },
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

// DynamoDB deletes expired items in the background and returns them until it does.
function readValue(item: Record<string, AttributeValue> | undefined): string | null {
  const expiresAt = item?.expiresAt?.N;
  if (expiresAt && isExpired(Number(expiresAt) * 1000)) return null;
  return item?.value?.S ?? null;
}

function isExpired(expiresAt: number | undefined): boolean {
  return expiresAt !== undefined && expiresAt <= Date.now();
}
