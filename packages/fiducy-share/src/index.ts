export { createAttestedKMSClient } from './attestedKMS.ts';
export { createDynamoItemStore, createMemoryItemStore } from './itemStore.ts';
export { deleteRecord, finishRecord, openRecord, startRecord } from './records.ts';
export { createKMSSecretSource, createLocalSecretSource } from './secretSource.ts';
export { createCachingShareWrapper } from './shareCache.ts';
export { createKMSShareWrapper, createLocalShareWrapper } from './shareWrapper.ts';
export { createUnlockChallenge, unlock } from './unlock.ts';
export { addUnlockMethod, listUnlockMethods } from './unlockMethods.ts';
export { mayManage, removeUnlockMethod } from './unlockMethods.ts';

export type { AttestedKMSOptions, KMSSender } from './types.ts';
export type { ChangeMethodFailure, FinishRecordFailure, FinishRecordInput } from './types.ts';
export type { ItemStore, MethodSummary, NewUnlockMethod } from './types.ts';
export type { OpenRecordFailure, OpenedRecord, PasskeyAssertion, RecordContext } from './types.ts';
export type {
  SecretSource,
  ShareWrapper,
  StartedRecord,
  StoredPasskey,
  UnlockChallenge
} from './types.ts';
export type { UnlockFailure, UnlockProof, UnlockedItems, UnwrapShareFailure } from './types.ts';
export type { VaultDependencies, VaultUser } from './types.ts';
