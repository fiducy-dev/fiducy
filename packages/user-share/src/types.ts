import type { Bytes, Result } from '@fiducy/core';
import type { FinishRecordFailure, FinishRecordInput } from '@fiducy/fiducy-share';
import type { PasskeyAssertion, PasskeyWithWrappingKey } from '@fiducy/fiducy-share';
import type { UnlockChallenge, UnlockFailure, UnlockedItems } from '@fiducy/fiducy-share';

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
    assertion: PasskeyAssertion
  ) => Promise<Result<UnlockedItems, UnlockFailure>>;
  finishRecord: (input: FinishRecordInput) => Promise<Result<null, FinishRecordFailure>>;
}

export interface WindowDependencies {
  vault: VaultClient;
  relyingPartyID: string;
}

export interface OpenedWrappingKey {
  wrappingKey: Bytes;
  firstPasskey: PasskeyWithWrappingKey | null;
}

export type OpenFailure = PasskeyFailure | UnlockFailure | UnwrapFailure | 'malformed_item';

export interface WrappingKeyAndShare {
  wrappingKey: Bytes;
  wrappedUserShare: string | null;
}
