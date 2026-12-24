import type { Bytes } from '@fiducy/core';
import type { AppKeyStatus, EnclaveKeySource, ProviderCall } from '@fiducy/enclave-channel';
import type { SealingKeyPair } from '@fiducy/enclave-channel';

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

export interface AppHalfContent {
  appShare: Bytes;
  rules: CallRules;
  call: ProviderCall | null;
}

export interface AppKey extends SealingKeyPair {
  storageKey: CryptoKey;
}

export interface AppKeyring {
  current: AppKey;
  previous: AppKey[];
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

export interface RegisterAppKeyInput {
  gatewayURL: string;
  appID: string;
  appSecret: string;
  keyring: AppKeyring;
}

export interface RegisteredAppKey extends AppKeyStatus {
  fingerprint: string;
}

export type ProviderFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface AcceptedHandle {
  recordID: string;
  storedShare: string;
}
