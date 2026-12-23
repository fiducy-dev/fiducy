import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import { encodeBase64URL, generateRandomBytes } from './encoding.ts';
import { openSealedRecord, sealRecord } from './sealedRecord.ts';
import type { FinishRecordFailure, FinishRecordInput, OpenRecordFailure } from './types.ts';
import type { OpenedRecord, PasskeyWithWrappingKey, RecordContext, SealedRecord } from './types.ts';
import type { StartedRecord, VaultDependencies, VaultUser } from './types.ts';
import { passkeysKey, pendingRecordKey, recordKey, userShareKey } from './vaultKeys.ts';

const RECORD_ID_LENGTH = 16;
const PENDING_MILLISECONDS = 15 * 60 * 1000;

export async function startRecord(
  { records, shareWrapper }: VaultDependencies,
  user: VaultUser,
  provider: string,
  apiKey: string
): Promise<StartedRecord> {
  const recordID = encodeBase64URL(generateRandomBytes(RECORD_ID_LENGTH));
  const context = { ...user, recordID };
  const { record, appShare, userShare } = await sealRecord(shareWrapper, context, provider, apiKey);
  const expiresAt = new Date(Date.now() + PENDING_MILLISECONDS);
  await records.create(pendingRecordKey(context), JSON.stringify(record), expiresAt);
  return { recordID, appShare, userShare };
}

export async function finishRecord(
  { records, userItems }: VaultDependencies,
  { context, wrappedUserShare, firstPasskey }: FinishRecordInput
): Promise<Result<null, FinishRecordFailure>> {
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

export async function openRecord(
  { records, shareWrapper }: VaultDependencies,
  context: RecordContext,
  shares: { appShare: Bytes; userShare: Bytes }
): Promise<Result<OpenedRecord, OpenRecordFailure | 'no_record'>> {
  try {
    const stored = await records.read(recordKey(context));
    if (!stored) return fail('no_record');
    const record = JSON.parse(stored) as SealedRecord;
    return await openSealedRecord(shareWrapper, context, record, shares);
  } finally {
    shares.appShare.fill(0);
    shares.userShare.fill(0);
  }
}

export async function deleteRecord(
  { records, userItems }: VaultDependencies,
  context: RecordContext
): Promise<boolean> {
  const record = await records.take(recordKey(context));
  await userItems.take(userShareKey(context));
  return record !== null;
}
