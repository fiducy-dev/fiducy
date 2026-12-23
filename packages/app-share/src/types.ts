import type { Bytes, Result } from '@fiducy/core';
import type { verifyGatewayAttestation } from '@fiducy/core/attestation';
import type { AttestationPolicyInput, FetchAttestation } from '@fiducy/core/attestation';

export const APP_SHARE_FORMAT_VERSION = 1;

export const APP_SHARE_LENGTH = 32;
export const NONCE_LENGTH = 12;

export interface AppShareContext {
  appID: string;
  userID: string;
  recordID: string;
}

export type AppUser = Omit<AppShareContext, 'recordID'>;

export interface OpenedAppShare {
  recordID: string;
  appShare: Bytes;
}

export interface CallRules {
  allowedModels?: string[];
  maximumOutputTokens?: number;
}

export interface ProviderCall {
  method: string;
  target: string;
  headers: Array<[name: string, value: string]>;
  body: Bytes;
}

export interface AppHalfContent {
  appShare: Bytes;
  rules: CallRules;
  call: ProviderCall | null;
}

export type OpenFailure =
  | 'malformed'
  | 'unsupported_version'
  | 'unknown_key'
  | 'wrong_key_or_tampered';

export interface AppKey extends SealingKeyPair {
  storageKey: CryptoKey;
}

export interface AppKeyring {
  current: AppKey;
  previous: AppKey[];
}

export interface EnclaveKey {
  id: Bytes;
  publicKey: Bytes;
}

export interface EnclaveKeySource {
  read: () => Promise<Result<EnclaveKey, string>>;
  forget: (keyID: Bytes) => Promise<void>;
}

export interface EnclaveKeySourceInput extends AttestationPolicyInput {
  fetch?: FetchAttestation;
  verifyAttestation?: typeof verifyGatewayAttestation;
}

export interface SealingKeyPair {
  id: Bytes;
  publicKey: Bytes;
  privateKey: CryptoKey;
}

export interface SealedBytes {
  encapsulatedKey: Bytes;
  ciphertext: Bytes;
}

export interface AppHalfInput {
  gatewayURL: string;
  appSecret: string;
  keyring: AppKeyring;
  enclaveKeys: EnclaveKeySource;
  storedShare: string;
  user: AppUser;
  requestID: string;
  rules: CallRules;
}

export type ProviderFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface AcceptedHandle {
  recordID: string;
  storedShare: string;
}

export type DecodeFailure = 'malformed' | 'unsupported_version';
