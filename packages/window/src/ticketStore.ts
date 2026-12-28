import type { SavedTicket } from './types.ts';

const DATABASE_NAME = 'fiducy-page';
const STORE_NAME = 'tickets';

export async function saveTicket(result: SavedTicket): Promise<void> {
  const { recordID, ticket, ticketID, expiresAt } = result;
  const saved: SavedTicket = { recordID, ticket, ticketID, expiresAt };
  await runOnStore('readwrite', (store) => store.put(saved, recordID));
}

export async function readTicket(recordID: string): Promise<SavedTicket | null> {
  const saved = await runOnStore<SavedTicket | undefined>('readonly', (store) =>
    store.get(recordID)
  );
  if (!saved) return null;
  if (saved.expiresAt > Date.now()) return saved;
  await deleteTicket(recordID);
  return null;
}

export async function deleteTicket(recordID: string): Promise<void> {
  await runOnStore('readwrite', (store) => store.delete(recordID));
}

async function runOnStore<Value>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest
): Promise<Value> {
  const opening = indexedDB.open(DATABASE_NAME, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore(STORE_NAME);
  const database = await waitFor<IDBDatabase>(opening);
  try {
    const transaction = database.transaction(STORE_NAME, mode);
    return await waitFor<Value>(run(transaction.objectStore(STORE_NAME)));
  } finally {
    database.close();
  }
}

function waitFor<Value>(request: IDBRequest): Promise<Value> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result as Value);
    request.onerror = () => reject(request.error);
  });
}
