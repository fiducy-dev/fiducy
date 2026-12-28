import type { Bytes } from '@fiducy/core';
import type { NewUnlockMethod, VaultUser } from '@fiducy/fiducy-share';

import { encodeBase64URL, encodeWrappedSecret } from './encoding.ts';
import type { SavedDevice, SecretKeys } from './types.ts';
import { wrapWrappingKey } from './wrap.ts';

const DATABASE_NAME = 'fiducy';
const STORE_NAME = 'devices';
const PROOF_LENGTH = 32;
const DEVICE_LABEL = 'fiducy device key v1';

export async function createDeviceMethod(
  user: VaultUser,
  wrappingKey: Bytes
): Promise<NewUnlockMethod> {
  const algorithm = { name: 'AES-GCM', length: 256 };
  const key = await crypto.subtle.generateKey(algorithm, false, ['encrypt', 'decrypt']);
  const proof = encodeBase64URL(crypto.getRandomValues(new Uint8Array(PROOF_LENGTH)));
  const { wrapped } = await wrapWrappingKey(toPrfKey(key), wrappingKey);
  await saveDevice(user, { key, proof });
  return { kind: 'device', proof, wrappedWrappingKey: encodeWrappedSecret(wrapped) };
}

export async function readDeviceKeys(user: VaultUser): Promise<SecretKeys | null> {
  const device = await runOnStore<SavedDevice | undefined>('readonly', (store) =>
    store.get(nameDevice(user))
  );
  return device ? { prfKey: toPrfKey(device.key), proof: device.proof } : null;
}

export async function forgetDevice(user: VaultUser): Promise<void> {
  await runOnStore('readwrite', (store) => store.delete(nameDevice(user)));
}

async function saveDevice(user: VaultUser, device: SavedDevice): Promise<void> {
  await runOnStore('readwrite', (store) => store.put(device, nameDevice(user)));
}

function toPrfKey(key: CryptoKey) {
  return { credentialID: new TextEncoder().encode(DEVICE_LABEL), key };
}

function nameDevice({ appID, userID }: VaultUser): string {
  return JSON.stringify([appID, userID]);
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
