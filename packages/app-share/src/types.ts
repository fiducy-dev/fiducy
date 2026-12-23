import type { Bytes } from '@fiducy/core';

// Bump this whenever the layout or the crypto of a handle, stored share or app half changes.
export const APP_SHARE_FORMAT_VERSION = 1;

export const APP_SHARE_LENGTH = 32;
export const NONCE_LENGTH = 12;

// Which record an app share belongs to. The same three IDs as the user share's context.
export interface AppShareContext {
  appId: string;
  userId: string;
  recordId: string;
}

// Who is signed in to the app. The record ID comes from the handle or the stored share.
export type AppUser = Omit<AppShareContext, 'recordId'>;

export interface OpenedAppShare {
  recordId: string;
  appShare: Bytes;
}

// Limits the enclave applies to a call. They matter most when the page writes the prompt,
// because then the app server never sees it.
export interface CallRules {
  allowedModels?: string[];
  maximumOutputTokens?: number;
}

// The call for the AI provider, when the app server writes the prompt.
export interface ProviderCall {
  method: string;
  // Path and query, for example "/openai/v1/chat/completions".
  target: string;
  headers: Array<[name: string, value: string]>;
  body: Bytes;
}

export interface AppHalfContent {
  appShare: Bytes;
  rules: CallRules;
  // Null when the page writes the prompt and sends it with its own half.
  call: ProviderCall | null;
}

export type OpenFailure =
  | 'malformed'
  | 'unsupported_version'
  | 'unknown_key'
  | 'wrong_key_or_tampered';
