export { createDynamoItemStore, createMemoryItemStore } from './itemStore.ts';
export { deleteRecord, finishRecord, openRecord, startRecord } from './records.ts';
export { createCachingShareSource } from './shareCache.ts';
export { createKmsShareSource, createLocalShareSource } from './shareSource.ts';
export { createUnlockChallenge, unlock } from './unlock.ts';

export type { ItemStore } from './itemStore.ts';
export type { PasskeyAssertion } from './passkeyAssertion.ts';
export type { FinishRecordFailure, FinishRecordInput, StartedRecord } from './records.ts';
export type { OpenRecordFailure, OpenedRecord } from './sealedRecord.ts';
export type { ShareSource, UnwrapShareFailure } from './shareSource.ts';
export type { PasskeyWithWrappingKey, RecordContext, StoredPasskey } from './types.ts';
export type { VaultDependencies, VaultUser } from './types.ts';
export type { UnlockChallenge, UnlockFailure, UnlockedItems } from './unlock.ts';
