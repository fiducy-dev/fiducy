import type { Bytes, Result } from '@fiducy/core';
import type { ChangeMethodFailure, FinishRecordFailure } from '@fiducy/fiducy-share';
import type { FinishRecordInput, NewUnlockMethod, PasskeyAssertion } from '@fiducy/fiducy-share';
import type { UnlockChallenge, UnlockFailure, UnlockProof } from '@fiducy/fiducy-share';
import type { UnlockedItems, VaultUser } from '@fiducy/fiducy-share';

export const USER_SHARE_FORMAT_VERSION = 1;

export const USER_SHARE_LENGTH = 32;
export const WRAPPING_KEY_LENGTH = 32;
export const PRF_OUTPUT_LENGTH = 32;
export const NONCE_LENGTH = 12;

export interface UserShareContext {
  appID: string;
  userID: string;
  recordID: string;
}

export interface WrappedSecret {
  version: number;
  nonce: Bytes;
  ciphertext: Bytes;
}

export interface WrappedWrappingKey {
  credentialID: Bytes;
  wrapped: WrappedSecret;
}

export interface WrappedUserShare {
  context: UserShareContext;
  wrapped: WrappedSecret;
}

export type UnwrapFailure = 'unsupported_version' | 'invalid_length' | 'wrong_key_or_tampered';

export interface PrfKey {
  credentialID: Bytes;
  key: CryptoKey;
}

export interface CreatePasskeyInput {
  relyingPartyID: string;
  accountName: string;
}

export interface CreatedPasskey {
  credentialID: Bytes;
  userHandle: Bytes;
  publicKey: Bytes;
  publicKeyAlgorithm: number;
  prfOutput: Bytes;
}

export interface UsePasskeyInput {
  relyingPartyID: string;
  challenge: Bytes;
  credentialIDs: Bytes[];
}

export interface UsedPasskey {
  credentialID: Bytes;
  assertion: PasskeyAssertion;
  prfOutput: Bytes;
}

export type PasskeyFailure =
  | 'passkeys_unavailable'
  | 'user_cancelled'
  | 'wrong_relying_party'
  | 'prf_unsupported';

export interface VaultClient {
  createChallenge: () => Promise<UnlockChallenge>;
  unlock: (
    recordID: string | null,
    proof: UnlockProof
  ) => Promise<Result<UnlockedItems, UnlockFailure>>;
  finishRecord: (input: FinishRecordInput) => Promise<Result<null, FinishRecordFailure>>;
  addMethod: (
    manageToken: string,
    newMethod: NewUnlockMethod
  ) => Promise<Result<null, ChangeMethodFailure>>;
}

export interface WindowDependencies {
  vault: VaultClient;
  relyingPartyID: string;
  accountName: string;
  user: VaultUser;
}

export interface OpenedVault {
  wrappingKey: Bytes;
  wrappedUserShare: string | null;
  manageToken: string | null;
}

export interface PreparedVault {
  wrappingKey: Bytes;
  firstMethods: NewUnlockMethod[];
  recoveryCode: string | null;
}

export interface CreatedRecoveryCode {
  recoveryCode: string;
  method: NewUnlockMethod;
}

export interface SecretKeys {
  prfKey: PrfKey;
  proof: string;
}

export interface SavedDevice {
  key: CryptoKey;
  proof: string;
}

export type OpenFailure = PasskeyFailure | UnlockFailure | UnwrapFailure | 'malformed_item';

export type AddMethodFailure = PasskeyFailure | ChangeMethodFailure;
