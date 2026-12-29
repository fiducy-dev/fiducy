import type { Bytes } from '@fiducy/core';
import { StringLike } from 'bun';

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

export interface StoredPasskey {
  credentialID: Bytes;
  userHandle: Bytes;
  publicKey: Bytes;
  publiicKeyAlgorithm: number;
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

export interface PrfKey {
  credentialID: Bytes;
  key: CryptoKey;
}

export type UnwrapFailure = 'unsupported_version' | 'invalid_length' | 'wrong_key_or_tampered';

export interface PasskeyAsserttion {
  credentialID: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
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
  assertion: PasskeyAsserttion;
  prfOutput: Bytes;
}

export type PasskeyFailure =
  | 'passkeys_unavailable'
  | 'user_cancelled'
  | 'wrong_relying_party'
  | 'prf_unsupported'
;

export interface NewSecretMethod {
  kind: 'device' | 'recovery_code';
  proof: string;
  wrappedWrappingKey: string;
}

export interface CreatedRecoveryCode {
  recoveryCode: string;
  method: NewSecretMethod;
}

export interface SecretKeys {
  prfKey: PrfKey;
  proof: string;
}
