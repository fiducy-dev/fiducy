export { createDynamoItemStore, createMemoryItemStore } from './itemStore.ts';
export { deleteRecord, finishRecord, openRecord, startRecord } from './records.ts';
export { createCachingShareWrapper } from './shareCache.ts';
export { createKMSShareWrapper, createLocalShareWrapper } from './shareWrapper.ts';
export { createUnlockChallenge, unlock } from './unlock.ts';

export type { FinishRecordFailure, FinishRecordInput, ItemStore } from './types.ts';
export type { OpenRecordFailure, OpenedRecord, PasskeyAssertion } from './types.ts';
export type { PasskeyWithWrappingKey, RecordContext, ShareWrapper } from './types.ts';
export type { StartedRecord, StoredPasskey, UnlockChallenge, UnlockFailure } from './types.ts';
export type { UnlockedItems, UnwrapShareFailure, VaultDependencies, VaultUser } from './types.ts';
