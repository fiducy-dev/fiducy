import { fail, succeed } from '@fiducy/core';
import type { Result } from '@fiducy/core';
import type { ItemStore, SecretSource } from '@fiducy/fiducy-share';

import { createTamperCheck } from './tamperCheck.ts';
import type { AppKeyStore, CheckedAppKey, FailureCode, StoredAppKey } from './types.ts';

const PENDING_MILLISECONDS = 7 * 24 * 60 * 60 * 1000;

export function createAppKeyStore(items: ItemStore, secrets: SecretSource): AppKeyStore {
  const tamperCheck = createTamperCheck(items, secrets);

  async function read(
    status: 'approved' | 'pending',
    appID: string
  ): Promise<Result<StoredAppKey | null, FailureCode>> {
    const stored = await items.read(appKeyItem(status, appID));
    if (!stored) return succeed(null);
    const { appKey, check } = JSON.parse(stored) as CheckedAppKey;
    const verified = await tamperCheck.verify([status, appID, JSON.stringify(appKey)], check);
    if (!verified.ok) return verified;
    if (verified.value) return succeed(appKey);
    console.error(`The ${status} key of ${appID} failed its tamper check`);
    return succeed(null);
  }

  async function write(
    status: 'approved' | 'pending',
    appID: string,
    appKey: StoredAppKey,
    expiresAt?: Date
  ): Promise<Result<null, FailureCode>> {
    const check = await tamperCheck.sign([status, appID, JSON.stringify(appKey)]);
    if (!check.ok) return check;
    const content: CheckedAppKey = { appKey, check: check.value };
    const itemKey = appKeyItem(status, appID);
    const current = await items.read(itemKey);
    const value = JSON.stringify(content);
    if (current && !expiresAt) {
      const isReplaced = await items.replace(itemKey, current, value);
      return isReplaced ? succeed(null) : fail('app-key-changed');
    }
    await items.take(itemKey);
    const isCreated = await items.create(itemKey, value, expiresAt);
    return isCreated ? succeed(null) : fail('app-key-changed');
  }

  return {
    tamperCheck,
    readApproved: (appID) => read('approved', appID),
    readPending: (appID) => read('pending', appID),
    savePending: (appID, publicKey) =>
      write(
        'pending',
        appID,
        { publicKey, savedAt: Date.now() },
        new Date(Date.now() + PENDING_MILLISECONDS)
      ),
    approve: async (appID, publicKey) => {
      const saved = await write('approved', appID, { publicKey, savedAt: Date.now() });
      if (saved.ok) await items.take(appKeyItem('pending', appID));
      return saved;
    }
  };
}

function appKeyItem(status: 'approved' | 'pending', appID: string): string {
  return JSON.stringify([`app-key-${status}`, appID]);
}
