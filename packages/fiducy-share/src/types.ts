import type { Bytes, Result } from '@fiducy/core';

export const RECORD_FORMAT_VERSION = 1;
export const SHARE_LENGTH = 32;

export interface VaultUser {
  appID: string;
  userID: string;
}

export interface RecordContext extends VaultUser {
  recordID: string;
}

export interface StoredPasskey {
  credentialID: string;
  userHandle: string;
  publicKey: string;
  publicKeyAlgorithm: number;
}

export interface PasskeyWithWrappingKey {
  passkey: StoredPasskey;
  wrappedWrappingKey: string;
}

export interface VaultDependencies {
  records: ItemStore;
  userItems: ItemStore;
  shareWrapper: ShareWrapper;
  windowOrigin: string;
}

export interface ItemStore {
  create: (key: string, value: string, expiresAt?: Date) => Promise<boolean>;
  read: (key: string) => Promise<string | null>;
  take: (key: string) => Promise<string | null>;
}

export interface PasskeyAssertion {
  credentialID: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
}

export interface ClientData {
  type?: unknown;
  challenge?: string;
  origin?: unknown;
  crossOrigin?: unknown;
}

export type AssertionFailure =
  | 'malformed_assertion'
  | 'wrong_origin'
  | 'user_not_verified'
  | 'invalid_signature';

export interface StartedRecord {
  recordID: string;
  appShare: Bytes;
  userShare: Bytes;
}

export interface FinishRecordInput {
  context: RecordContext;
  wrappedUserShare: string;
  firstPasskey: PasskeyWithWrappingKey | null;
}

export type FinishRecordFailure = 'record_not_pending' | 'passkey_exists' | 'passkey_missing';

export interface SealedRecord {
  version: number;
  provider: string;
  nonce: string;
  encryptedApiKey: string;
  wrappedFiducyShare: string;
}

export interface NewRecord {
  record: SealedRecord;
  appShare: Bytes;
  userShare: Bytes;
}

export interface OpenedRecord {
  provider: string;
  apiKey: string;
}

export type OpenRecordFailure = UnwrapShareFailure | 'unsupported_version';

export interface CachedShare {
  share: Bytes;
  timer: ReturnType<typeof setTimeout>;
}

export interface ShareWrapper {
  wrap: (context: RecordContext, fiducyShare: Bytes) => Promise<string>;
  unwrap: (context: RecordContext, wrapped: string) => Promise<Result<Bytes, UnwrapShareFailure>>;
}

export type UnwrapShareFailure = 'kms_unavailable' | 'kms_refused' | 'wrong_key_or_tampered';

export interface DataKeyShares {
  appShare: Bytes;
  fiducyShare: Bytes;
  userShare: Bytes;
}

export interface UnlockChallenge {
  challenge: string;
  credentialIDs: string[];
}

export interface UnlockedItems {
  wrappedWrappingKey: string;
  wrappedUserShare: string | null;
}

export type UnlockFailure =
  | AssertionFailure
  | 'unknown_challenge'
  | 'unknown_passkey'
  | 'no_record';
