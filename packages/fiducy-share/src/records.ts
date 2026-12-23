import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import { encodeBase64URL, generateRandomBytes } from './encoding.ts';
import { openSealedRecord, sealRecord } from './sealedRecord.ts';
import type { OpenRecordFailure, OpenedRecord, SealedRecord } from './sealedRecord.ts';
import type { PasskeyWithWrappingKey, RecordContext } from './types.ts';
import type { VaultDependencies, VaultUser } from './types.ts';
import { passkeysKey, pendingRecordKey, recordKey, userShareKey } from './vaultKeys.ts';

const RECORD_ID_LENGTH = 16;
const PENDING_MILLISECONDS = 15 * 60 * 1000;

export interface StartedRecord {
  recordId: string;
  appShare: Bytes;
  userShare: Bytes;
}

export interface FinishRecordInput {
  context: RecordContext;
  wrappedUserShare: string;
  // Only for the user's first API key in this app.
  firstPasskey: PasskeyWithWrappingKey | null;
}

export type FinishRecordFailure = 'record_not_pending' | 'passkey_exists' | 'passkey_missing';

// Step one of adding an API key. The record can't be used until the window has stored the user's
// wrapped share. If the window closes first, the record expires by itself.
export async function startRecord(
  { records, shareSource }: VaultDependencies,
  user: VaultUser,
  provider: string,
  apiKey: string
): Promise<StartedRecord> {
  const recordId = encodeBase64URL(generateRandomBytes(RECORD_ID_LENGTH));
  const context = { ...user, recordId };
  const { record, appShare, userShare } = await sealRecord(shareSource, context, provider, apiKey);
  const expiresAt = new Date(Date.now() + PENDING_MILLISECONDS);
  await records.create(pendingRecordKey(context), JSON.stringify(record), expiresAt);
  return { recordId, appShare, userShare };
}

// Step two. The record becomes usable last, once everything it needs is stored.
export async function finishRecord(
  { records, userItems }: VaultDependencies,
  { context, wrappedUserShare, firstPasskey }: FinishRecordInput
): Promise<Result<null, FinishRecordFailure>> {
  // A session alone may add the first passkey, but never another one. Otherwise a hacked app
  // could put its own passkey on somebody's keys.
  const hasPasskey = (await userItems.read(passkeysKey(context))) !== null;
  if (hasPasskey && firstPasskey) return fail('passkey_exists');
  if (!hasPasskey && !firstPasskey) return fail('passkey_missing');

  const record = await records.take(pendingRecordKey(context));
  if (!record) return fail('record_not_pending');

  if (firstPasskey) {
    const passkeys = JSON.stringify([firstPasskey]);
    if (!(await userItems.create(passkeysKey(context), passkeys))) return fail('passkey_exists');
  }
  await userItems.create(userShareKey(context), wrappedUserShare);
  await records.create(recordKey(context), record);
  return succeed(null);
}

// For each AI call. It wipes both shares, whether or not the record opens. The context comes from the user's ticket and the shares from the two halves.
export async function openRecord(
  { records, shareSource }: VaultDependencies,
  context: RecordContext,
  shares: { appShare: Bytes; userShare: Bytes }
): Promise<Result<OpenedRecord, OpenRecordFailure | 'no_record'>> {
  try {
    const stored = await records.read(recordKey(context));
    if (!stored) return fail('no_record');
    const record = JSON.parse(stored) as SealedRecord;
    return await openSealedRecord(shareSource, context, record, shares);
  } finally {
    shares.appShare.fill(0);
    shares.userShare.fill(0);
  }
}

// Without Fiducy's share the other two are useless, so that one goes first.
export async function deleteRecord(
  { records, userItems }: VaultDependencies,
  context: RecordContext
): Promise<boolean> {
  const record = await records.take(recordKey(context));
  await userItems.take(userShareKey(context));
  return record !== null;
}
