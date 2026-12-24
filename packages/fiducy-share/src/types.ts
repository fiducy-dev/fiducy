import type { DecryptCommand, DecryptCommandOutput, EncryptCommand } from '@aws-sdk/client-kms';
import type { EncryptCommandOutput, KMSClientConfig } from '@aws-sdk/client-kms';
import type {
  GenerateDataKeyWithoutPlaintextCommand,
  GenerateDataKeyWithoutPlaintextCommandOutput
} from '@aws-sdk/client-kms';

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

export interface NewPasskeyMethod {
  kind: 'passkey';
  passkey: StoredPasskey;
  wrappedWrappingKey: string;
}

export interface NewSecretMethod {
  kind: 'device' | 'recovery_code';
  proof: string;
  wrappedWrappingKey: string;
}

export type NewUnlockMethod = NewPasskeyMethod | NewSecretMethod;

export interface MethodDetails {
  id: string;
  addedAt: number;
  expiresAt: number | null;
}

export type StoredSecretMethod = Omit<NewSecretMethod, 'proof'> & { proofHash: string };
export type StoredUnlockMethod = MethodDetails & (NewPasskeyMethod | StoredSecretMethod);
export type MethodSummary = MethodDetails & Pick<NewUnlockMethod, 'kind'>;

export type ChangeMethodFailure =
  | 'unknown_manage_token'
  | 'unknown_method'
  | 'last_method'
  | 'too_many_changes';

export type UnlockProof =
  | { kind: 'passkey'; assertion: PasskeyAssertion }
  | { kind: 'secret'; proof: string };

export interface VaultDependencies {
  records: ItemStore;
  userItems: ItemStore;
  shareWrapper: ShareWrapper;
  windowOrigin: string;
}

export interface ItemStore {
  create: (key: string, value: string, expiresAt?: Date) => Promise<boolean>;
  read: (key: string) => Promise<string | null>;
  replace: (key: string, oldValue: string, newValue: string) => Promise<boolean>;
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
  firstMethods: NewUnlockMethod[];
}

export type FinishRecordFailure = 'record_not_pending' | 'method_exists' | 'method_missing';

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

export interface SecretSource {
  create: () => Promise<string>;
  open: (wrapped: string) => Promise<Result<Bytes, UnwrapShareFailure>>;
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
  hasMethods: boolean;
}

export interface UnlockedItems {
  wrappedWrappingKey: string;
  wrappedUserShare: string | null;
  manageToken: string | null;
}

export type UnlockFailure = AssertionFailure | 'unknown_challenge' | 'unknown_method' | 'no_record';

export interface KMSSender {
  send(command: DecryptCommand): Promise<DecryptCommandOutput>;
  send(command: EncryptCommand): Promise<EncryptCommandOutput>;
  send(
    command: GenerateDataKeyWithoutPlaintextCommand
  ): Promise<GenerateDataKeyWithoutPlaintextCommandOutput>;
}

export interface AttestedKMSOptions
  extends Pick<KMSClientConfig, 'credentials' | 'endpoint' | 'region'> {
  attest: (publicKey: Bytes) => Promise<Bytes>;
  certificateAuthority?: string;
}

export interface ASN1Element {
  tag: number;
  content: Bytes;
  children: ASN1Element[];
  end: number;
}

export interface RecipientEnvelope {
  encryptedKey: Bytes;
  initializationVector: Bytes;
  ciphertext: Bytes;
}
